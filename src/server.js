import { createServer } from 'node:http'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { scrypt } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { openStore, digest, json, now } from './store.js'
import { fixedCompare, hashPassword, roles, totpStep } from './auth.js'
import { createEngine, day, err, idOk, localeOk, phoneOk, stringOk, templateNameOk, uuidOk } from './engine.js'
import { createProvider } from './provider.js'
import { createPlanner } from './planner.js'
import { directChatHandoffs, handoffs, messagingCapabilities } from './capabilities.js'
import { identityFingerprint, liveSecurity, privateJson, providerIdOk } from './security.js'

const derive = promisify(scrypt)
const readers = roles
const writers = ['owner', 'admin', 'operator']
const reviewers = ['owner', 'admin', 'reviewer']
const admins = ['owner', 'admin']
const auditors = ['owner', 'admin', 'auditor']
const mockActors = [
  { id: 'operator', workspace: 'demo', role: 'operator' },
  { id: 'reviewer', workspace: 'demo', role: 'reviewer' },
  { id: 'owner', workspace: 'demo', role: 'owner' }
]
const mockSetup = { token: 'simulator-verify', secret: 'simulator-webhook-secret' }
const dummyHash = '00000000000000000000000000000000:' + '0'.repeat(128)
const assets = new Map([
  ['/app.js', ['text/javascript; charset=utf-8', readFileSync(new URL('../public/app.js', import.meta.url))]],
  ['/styles.css', ['text/css; charset=utf-8', readFileSync(new URL('../public/styles.css', import.meta.url))]]
])
const index = readFileSync(new URL('../public/index.html', import.meta.url))
const pagePaths = new Set(['/', '/login', '/workspace', '/accounts', '/inbox', '/contacts', '/media', '/groups',
  '/publishing', '/calls', '/handoffs', '/business', '/assistant', '/workflows', '/jobs', '/approvals', '/engines', '/reports', '/audit', '/settings'])
const mimeTypes = {
  'image/jpeg': { kind: 'image', size: 5, signature: 'ffd8ff' },
  'image/png': { kind: 'image', size: 5, signature: '89504e470d0a1a0a' },
  'application/pdf': { kind: 'document', size: 20, signature: '255044462d' },
  'video/mp4': { kind: 'video', size: 16, signature: '66747970', offset: 4 },
  'audio/mp4': { kind: 'audio', size: 16, signature: '66747970', offset: 4 }
}
const csv = value => '"' + String(value ?? '').replace(/"/g, '""') + '"'
const likePattern = value => '%' + value.replace(/[!%_]/g, '!$&') + '%'

async function readBody(req, max = 1024 * 1024) {
  if (Number(req.headers['content-length']) > max) throw err(413, 'Request is too large.')
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > max) {
      req.resume()
      throw err(413, 'Request is too large.')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw err(415, 'Send JSON request data.')
  const bytes = await readBody(req, 64 * 1024)
  try {
    const body = JSON.parse(bytes)
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch {}
  throw err(400, 'Send a valid JSON object.')
}

function scanFile(command, bytes) {
  return new Promise((resolve, reject) => {
    const process = spawn(command, ['--no-summary', '-'], { stdio: ['pipe', 'ignore', 'ignore'], timeout: 15000 })
    process.on('error', () => reject(err(503, 'Media scanner unavailable.')))
    process.on('close', code => code === 0 ? resolve() : reject(
      code === 1 ? err(400, 'Media rejected by scanner.') : err(503, 'Media scanner unavailable.')))
    process.stdin.on('error', () => {})
    process.stdin.end(bytes)
  })
}

function credentials(env, demo) {
  const users = demo ? mockActors.map(user => ({ ...user, hash: hashPassword('local-demo-password') })) :
    privateJson(env.USERS_FILE, 'USERS_FILE')
  if (!Array.isArray(users) || users.length === 0 || users.some(user =>
    !idOk(user.id) || ['system','provider','worker'].includes(user.id) || !idOk(user.workspace) || !roles.includes(user.role) ||
    !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(user.hash ?? '') ||
    (!demo && !/^[A-Z2-7]{32,128}$/.test(user.totp ?? '')) ||
    (user.accounts && (!Array.isArray(user.accounts) || !user.accounts.every(uuidOk))))) {
    throw new Error('Invalid user configuration. Live users require a password hash and a base32 TOTP secret.')
  }
  const indexed = new Map(users.map(user => [`${user.workspace}:${user.id}`, user]))
  if (indexed.size !== users.length) throw new Error('Duplicate workspace user.')
  return indexed
}

export function createApp({ env = process.env, fetcher, modelFetcher, database } = {}) {
  const demo = (env.APP_MODE ?? 'demo') === 'demo'
  if (!demo && env.APP_MODE !== 'live') throw new Error('APP_MODE must be demo or live.')
  const verify = demo ? mockSetup : { token: env.WEBHOOK_VERIFY_TOKEN, secret: env.META_APP_SECRET }
  if (!demo && (!stringOk(verify.token, 256) || verify.token.length < 24 ||
      !stringOk(verify.secret, 256) || verify.secret.length < 24)) {
    throw new Error('Set WEBHOOK_VERIFY_TOKEN and META_APP_SECRET in live mode.')
  }
  const users = credentials(env, demo)
  const security = demo ? null : liveSecurity(env, users)
  const cookieName = demo ? 'workspace_session' : '__Host-workspace_session'
  const sessionCookie = new RegExp('(?:^|;\\s*)' + cookieName + '=([\\w-]{43})(?:;|$)')
  const identities = new Map([...users].map(([key, user]) => [key, identityFingerprint(user, demo)]))
  const path = database ?? env.DATABASE_PATH ?? (demo ? './data/demo.sqlite' : './data/live.sqlite')
  const store = openStore(path, security?.integrityKey)
  const provider = createProvider(env, fetcher, security?.allows)
  const planner = createPlanner(demo ? {} : env, modelFetcher)
  function canDispatch(job) {
    const authorized = (id, allowed) => {
      const member = users.get(`${job.workspace}:${id}`)
      return member && allowed.includes(member.role) && (!member.accounts || member.accounts.includes(job.account))
    }
    const workflow = /^workflow:([a-f0-9-]{36})@(\d+)$/.exec(job.actor)
    const requesterAllowed = workflow ? Boolean(get(
      "SELECT id FROM workflows WHERE id=? AND version=? AND account=? AND status='published'",
      workflow[1], Number(workflow[2]), job.account)) : authorized(job.actor, writers)
    return requesterAllowed && authorized(job.reviewer, reviewers)
  }

  const engine = createEngine(store, provider, canDispatch)
  const { get, all, run, transaction, audit, seal } = store
  transaction(() => {
    const mode = demo ? 'demo' : 'live'
    run('INSERT OR IGNORE INTO installation VALUES(1,?)', mode)
    if (get('SELECT mode FROM installation WHERE id=1').mode !== mode) throw new Error('Use a separate database for each app mode.')
    for (const { workspace } of users.values()) run('INSERT OR IGNORE INTO settings(workspace) VALUES(?)', workspace)
    if (!demo) return
    const seeded = run("INSERT OR IGNORE INTO accounts VALUES('demo-business','demo','Northstar Support','simulator','15550000000',NULL,0)")
    if (!seeded.changes) return
    const samples = [
      ['15550102030', 'Aisha Malik', 'Hi, can you confirm tomorrow’s appointment?'],
      ['15550102031', 'Daniel Reed', 'Could you send me an update on my order?'],
      ['15550102032', 'Samira Khan', 'Thank you, that answers my question.']
    ]
    const account = get("SELECT * FROM accounts WHERE id='demo-business'")
    for (const [idx, [phone, name, text]] of samples.entries()) {
      engine.inbound(account, { id: `sample-${idx}`, from: phone, type: 'text',
        timestamp: Math.floor(now() / 1000) - (idx + 1) * 1800, text: { body: text } }, name)
      engine.recordConsent(account, phone, 'system', 'opted_in', 'Synthetic demo data', null)
    }
    run('INSERT OR IGNORE INTO templates VALUES(?,?,?,?,?)', account.id, 'appointment_reminder',
      'en_US', 'Hello {{1}}, this is a reminder about your appointment on {{2}}.', 2)
  })

  function cookieToken(req) {
    return sessionCookie.exec(req.headers.cookie ?? '')?.[1]
  }

  function activeSession(hash) {
    const current = now()
    const session = get(`SELECT sessions.*, fingerprint, last_seen FROM sessions
      JOIN session_authorizations USING(token) WHERE token=? AND expires>? AND last_seen>?`,
    hash, current, current - (demo ? 8 : 0.5) * 3600000)
    const key = session && `${session.workspace}:${session.actor}`
    if (!session || identities.get(key) !== session.fingerprint) throw err(401, 'Sign in to continue.')
    if (session.last_seen + 60000 < current) run('UPDATE session_authorizations SET last_seen=? WHERE token=?', current, hash)
    return users.get(key)
  }

  function scopedAccounts(user) {
    return all('SELECT * FROM accounts WHERE workspace=? ORDER BY name,id', user.workspace)
      .filter(account => !user.accounts || user.accounts.includes(account.id))
  }

  function getAccount(user, id) {
    const account = get('SELECT * FROM accounts WHERE workspace=? AND id=?', user.workspace, id ?? '')
    if (!account || (user.accounts && !user.accounts.includes(id))) throw err(404, 'Account not found.')
    return account
  }

  function requireRole(user, allowed) {
    if (!allowed.includes(user.role)) throw err(403, 'Your role does not allow this action.')
  }

  function listAudit(user, account, query) {
    const before = Number(query.get('before') ?? Number.MAX_SAFE_INTEGER)
    const search = likePattern((query.get('q') ?? '').slice(0, 100))
    if (!Number.isSafeInteger(before) || before < 1) throw err(400, 'Invalid audit cursor.')
    return all(`SELECT * FROM audit WHERE workspace=? AND seq<? AND (?='' OR account=?)
      AND (event LIKE ? ESCAPE '!' OR COALESCE(target,'') LIKE ? ESCAPE '!')
      AND (? IS NULL OR account IN (SELECT value FROM json_each(?)))
      ORDER BY seq DESC LIMIT 100`, user.workspace, before, account ?? '', account ?? '', search, search,
    user.accounts ? 1 : null, json(user.accounts ?? []))
  }

  function presentJob(job, user) {
    const { id, account, status, created, updated, due, expires, attempt, outcome, actor, reviewer, approval_expires } = job
    return { id, account, status, created, updated, due, expires, attempt, outcome: user.role === 'auditor' &&
      outcome?.startsWith('Operator evidence: ') ? 'Manual evidence recorded' : outcome, actor, reviewer,
      approval_expires, ...(user.role !== 'auditor' ? JSON.parse(job.payload) : {}) }
  }

  function writeAudit(user, event, account, target, trace) {
    audit(user.workspace, user.id, event, { account, target, trace })
  }

  function headers(res, trace) {
    res.setHeader('X-Request-Id', trace)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    if (!demo) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
  }

  function respond(res, status, body, contentType = 'application/json; charset=utf-8') {
    res.writeHead(status, { 'Content-Type': contentType })
    res.end(contentType.startsWith('application/json') ? json(body) : body)
  }

  async function login(req, res, trace) {
    const { username, password, workspace, code } = await readJson(req)
    if (!idOk(username) || !idOk(workspace) || !stringOk(password, 256)) throw err(400, 'Enter a workspace, username and password.')
    const key = `${workspace}:${username}`
    const current = now()
    transaction(() => {
      for (const [bucket, limit] of [[digest(key), 8], [digest(req.socket.remoteAddress ?? 'local'), 100]]) {
        const record = get('SELECT * FROM login_limits WHERE bucket=?', bucket)
        if (record?.until > current && record.count >= limit) throw err(429, 'Too many sign-in attempts. Try again later.')
        run(`INSERT INTO login_limits VALUES(?,1,?)
          ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN until>? THEN count+1 ELSE 1 END,
          until=CASE WHEN until>? THEN until ELSE excluded.until END`, bucket, current + 15 * 60000, current, current)
      }
    })
    const user = users.get(key)
    const [salt, saved] = (user?.hash ?? dummyHash).split(':')
    const derived = (await derive(password, salt, 64)).toString('hex')
    const valid = fixedCompare(derived, saved)
    const step = user?.totp ? totpStep(user.totp, typeof code === 'string' ? code : '') : null
    if (!valid || !user || (!demo && step === null)) throw err(401, 'Sign-in failed. Check your workspace, credentials and authenticator.')
    const token = randomBytes(32).toString('base64url')
    const expires = current + 8 * 3600000
    transaction(() => {
      if (step !== null && !run('INSERT OR IGNORE INTO used_totp VALUES(?,?)', key, step).changes) {
        throw err(401, 'Use a fresh authenticator code.')
      }
      run('DELETE FROM login_limits WHERE bucket=?', digest(key))
      const previous = cookieToken(req)
      if (previous) run('DELETE FROM sessions WHERE token=?', digest(previous))
      const hashedToken = digest(token)
      run('INSERT INTO sessions VALUES(?,?,?,?)', hashedToken, user.id, user.workspace, expires)
      run('INSERT INTO session_authorizations VALUES(?,?,?)', hashedToken, identities.get(key), current)
      writeAudit(user, 'session.signed_in', null, null, trace)
    })
    res.setHeader('Set-Cookie', `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${demo ? '' : '; Secure'}`)
    respond(res, 200, { user: { id: user.id, role: user.role, workspace: user.workspace } })
  }

  async function webhook(req, res, url) {
    if (req.method === 'GET') {
      const token = url.searchParams.get('hub.verify_token') ?? ''
      const challenge = url.searchParams.get('hub.challenge')
      if (url.searchParams.get('hub.mode') !== 'subscribe' || !fixedCompare(token, verify.token) || !/^\d{1,100}$/.test(challenge ?? '')) {
        throw err(403, 'Webhook verification failed.')
      }
      return respond(res, 200, challenge, 'text/plain; charset=utf-8')
    }
    if (req.method !== 'POST') throw err(405, 'Unsupported webhook method.')
    const bytes = await readBody(req)
    const signature = 'sha256=' + createHmac('sha256', verify.secret).update(bytes).digest('hex')
    if (!fixedCompare(req.headers['x-hub-signature-256'] ?? '', signature)) throw err(403, 'Webhook signature mismatch.')
    let body
    try { body = JSON.parse(bytes) } catch { throw err(400, 'Invalid webhook JSON.') }
    if (body?.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) throw err(400, 'Invalid WhatsApp webhook envelope.')
    transaction(() => {
      for (const entry of body.entry) {
        if (!Array.isArray(entry?.changes)) continue
        for (const change of entry.changes) {
          const value = change?.value
          const phoneId = value?.metadata?.phone_number_id
          if (change?.field !== 'messages' || !providerIdOk(phoneId)) continue
          const account = get('SELECT * FROM accounts WHERE phone_id=? AND mode=?', phoneId, demo ? 'simulator' : 'meta')
          if (!account || (account.mode === 'meta' && (entry.id !== account.business_id || !security.allows(account)))) continue
          for (const message of Array.isArray(value.messages) ? value.messages : []) {
            if (!message || typeof message !== 'object') continue
            const contact = Array.isArray(value.contacts) ? value.contacts.find(item => item?.wa_id === message.from) : null
            engine.inbound(account, message, contact?.profile?.name)
          }
          for (const status of Array.isArray(value.statuses) ? value.statuses : []) {
            if (status && typeof status === 'object') engine.recordReceipt(account, status)
          }
        }
      }
    })
    respond(res, 200, { received: true })
  }

  let activeUploads = 0

  async function handle(req, res) {
    const trace = randomUUID()
    headers(res, trace)
    try {
      const url = new URL(req.url, 'http://localhost')
      const parts = url.pathname.split('/').filter(Boolean)
      const method = req.method
      if (url.pathname === '/healthz' && method === 'GET') {
        get('SELECT 1')
        return respond(res, 200, { status: 'ok' })
      }
      if (url.pathname === '/v1/webhooks/meta') return await webhook(req, res, url)
      if (method === 'GET' && assets.has(url.pathname)) {
        const [type, content] = assets.get(url.pathname)
        return respond(res, 200, content, type)
      }
      if (method === 'GET' && pagePaths.has(url.pathname)) return respond(res, 200, index, 'text/html; charset=utf-8')
      if (parts.shift() !== 'v1') throw err(404, 'Page not found.')
      if (method !== 'GET' && (req.headers['sec-fetch-site'] === 'cross-site' ||
          (security && req.headers.origin !== security.origin))) throw err(403, 'Cross-site request denied.')
      if (parts.length > 3) throw err(404, 'API route not found.')
      const [resource, rawId, action] = parts
      let id
      try { id = rawId === undefined ? undefined : decodeURIComponent(rawId) } catch { throw err(400, 'Invalid resource ID.') }
      if (resource === 'mode' && method === 'GET') return respond(res, 200, { demo })
      if (resource === 'login' && method === 'POST') return await login(req, res, trace)
      const token = cookieToken(req)
      if (!token) throw err(401, 'Sign in to continue.')
      const sessionHash = digest(token)
      const user = activeSession(sessionHash)
      const readAuthenticatedJson = async () => {
        const body = await readJson(req)
        activeSession(sessionHash)
        return body
      }
      const send = (data, status = 200) => respond(res, status, data)
      const settings = () => get('SELECT stopped,retention_days FROM settings WHERE workspace=?', user.workspace)
      if (resource === 'session' && method === 'GET') return send({
        user: { id: user.id, role: user.role, workspace: user.workspace }, demo, modelDrafting: planner.configured, ...settings()
      })
      if (resource === 'session' && method === 'DELETE') {
        transaction(() => {
          run('DELETE FROM sessions WHERE token=?', sessionHash)
          writeAudit(user, 'session.signed_out', null, null, trace)
        })
        res.setHeader('Set-Cookie', `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${demo ? '' : '; Secure'}`)
        return send({ ok: true })
      }
      if (resource === 'sessions' && method === 'DELETE') {
        requireRole(user, admins)
        if (user.accounts) throw err(403, 'Workspace access is required.')
        if (!idOk(id) || !users.has(`${user.workspace}:${id}`)) throw err(404, 'Workspace user not found.')
        transaction(() => {
          run('DELETE FROM sessions WHERE workspace=? AND actor=?', user.workspace, id ?? '')
          writeAudit(user, 'session.revoked', null, id ?? null, trace)
        })
        return send({ ok: true })
      }
      if (resource === 'accounts' && method === 'GET' && !id) {
        const accounts = scopedAccounts(user)
        return send(admins.includes(user.role) ? accounts : accounts.map(({ id, name, mode, paused }) => ({ id, name, mode, paused })))
      }
      if (resource === 'accounts' && method === 'POST' && !id) {
        requireRole(user, admins)
        if (user.accounts) throw err(403, 'Account-scoped users cannot add accounts.')
        const { name, mode, phoneId, businessId } = await readAuthenticatedJson()
        if (!stringOk(name, 100) || ![demo ? 'simulator' : 'meta', 'manual'].includes(mode) ||
            (mode === 'meta' && (!providerIdOk(phoneId) || !providerIdOk(businessId)))) throw err(400, 'Provide a name, valid provider and required Meta phone number and business account IDs.')
        if (mode === 'meta' && !security.allows({ workspace: user.workspace, phone_id: phoneId, business_id: businessId })) {
          throw err(403, 'This Meta account is not assigned to the workspace.')
        }
        const account = transaction(() => {
          if (mode === 'meta' && get('SELECT id FROM accounts WHERE phone_id=?', phoneId)) throw err(409, 'This provider phone ID is already registered.')
          const key = randomUUID()
          run('INSERT INTO accounts(id,workspace,name,mode,phone_id,business_id) VALUES(?,?,?,?,?,?)',
            key, user.workspace, name.trim(), mode, mode === 'meta' ? phoneId : null, mode === 'meta' ? businessId : null)
          writeAudit(user, 'account.created', key, null, trace)
          return getAccount(user, key)
        })
        return send(account, 201)
      }
      if (resource === 'settings' && method === 'GET') {
        requireRole(user, admins)
        return send(settings())
      }
      if (resource === 'settings' && method === 'PATCH') {
        requireRole(user, admins)
        if (user.accounts) throw err(403, 'Workspace access is required.')
        const { stopped, retention_days: retention } = await readAuthenticatedJson()
        if (stopped !== undefined && typeof stopped !== 'boolean') throw err(400, 'Set stopped to true or false.')
        if (retention !== undefined && (!Number.isInteger(retention) || retention < 30 || retention > 365)) throw err(400, 'Retention must be 30 to 365 days.')
        transaction(() => {
          if (stopped !== undefined) {
            run('UPDATE settings SET stopped=? WHERE workspace=?', Number(stopped), user.workspace)
            writeAudit(user, stopped ? 'dispatch.stopped' : 'dispatch.resumed', null, null, trace)
          }
          if (retention !== undefined) {
            run('UPDATE settings SET retention_days=? WHERE workspace=?', retention, user.workspace)
            writeAudit(user, 'retention.changed', null, String(retention), trace)
          }
        })
        return send(settings())
      }

      if (resource === 'audit' && method === 'GET') {
        requireRole(user, auditors)
        const account = url.searchParams.get('account')
        if (account) getAccount(user, account)
        const rows = listAudit(user, account, url.searchParams)
        if (id === 'export') {
          const fields = ['seq', 'created', 'actor', 'account', 'event', 'target', 'trace', 'hash']
          res.setHeader('Content-Disposition', 'attachment; filename="audit.csv"')
          return respond(res, 200, fields.join(',') + '\n' + rows.map(row =>
            fields.map(field => csv(/^[=+@\-\t\r\n]/.test(String(row[field] ?? '')) ? "'" + row[field] : row[field])).join(',')).join('\n'),
          'text/csv; charset=utf-8')
        }
        return send(rows)
      }
      if (resource === 'jobs' || resource === 'approvals') {
        if (resource === 'approvals') requireRole(user, reviewers)
        if (id) {
          const job = engine.jobFor(id)
          if (!job) throw err(404, 'Job not found.')
          getAccount(user, job.account)
          if (resource === 'jobs' && method === 'GET' && action === 'open') {
            requireRole(user, writers)
            if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') throw err(403, 'Open the handoff from the workspace.')
            if (!admins.includes(user.role) && job.actor !== user.id) throw err(403, 'Only the requester or an administrator can open this handoff.')
            if (demo || job.status !== 'manual_ready' || settings().stopped) throw err(409, 'This handoff is not ready to open in WhatsApp.')
            const handoff = JSON.parse(job.payload).action
            if (handoff?.kind !== 'manual') throw err(409, 'The job is not a manual handoff.')
            const location = transaction(() => {
              engine.requireDispatch(job, getAccount(user, job.account), handoff)
              writeAudit(user, 'job.handoff_opened', job.account, job.id, trace)
              return handoff.phone && directChatHandoffs.has(handoff.operation) && phoneOk(handoff.phone)
                ? 'https://wa.me/' + handoff.phone : 'https://web.whatsapp.com/'
            })
            res.writeHead(303, { Location: location })
            return res.end()
          }
          if (method === 'GET' && !action) {
            const detail = presentJob(job, user)
            const quote = detail.action?.reply && get('SELECT body FROM messages WHERE account=? AND phone=? AND id=?',
              job.account, detail.action.phone, detail.action.reply)?.body
            const asset = detail.action?.media && get('SELECT filename,mime FROM media WHERE account=? AND id=?', job.account, detail.action.media)
            return send({ ...detail, quote, asset, attempts: all('SELECT * FROM attempts WHERE job=? ORDER BY number', id) })
          }
          if (method === 'POST') {
            const body = await readAuthenticatedJson()
            const result = transaction(() => {
              const fresh = engine.jobFor(id)
              if (resource === 'approvals' && action === 'decision') return engine.decide(fresh, user.id, body.decision, trace)
              if (resource !== 'jobs' || !['cancel', 'complete'].includes(action)) throw err(404, 'Unknown job operation.')
              requireRole(user, writers)
              if (!admins.includes(user.role) && fresh.actor !== user.id) throw err(403, 'Only the requester or an administrator can change this job.')
              if (action === 'cancel' && ['awaiting_approval', 'queued', 'manual_ready', 'rate_limited'].includes(fresh.status)) {
                engine.updateStatus(fresh, 'cancelled', 'Cancelled before dispatch', user.id, trace)
              } else if (action === 'complete' && fresh.status === 'manual_ready' && !settings().stopped && stringOk(body.evidence, 500)) {
                engine.requireDispatch(fresh, getAccount(user, fresh.account), JSON.parse(fresh.payload).action)
                engine.updateStatus(fresh, 'succeeded', 'Operator evidence: ' + body.evidence.trim(), user.id, trace)
              } else throw err(409, 'This action is unavailable for the current job state.')
              return engine.jobFor(id)
            })
            return send(presentJob(result, user))
          }
        }
      }

      const accountId = resource === 'accounts' ? id : url.searchParams.get('account')
      const account = getAccount(user, accountId)
      if (resource === 'accounts' && action === 'state' && method === 'PATCH') {
        requireRole(user, admins)
        const { paused } = await readAuthenticatedJson()
        if (typeof paused !== 'boolean') throw err(400, 'Set paused to true or false.')
        transaction(() => {
          run('UPDATE accounts SET paused=? WHERE id=?', Number(paused), account.id)
          writeAudit(user, paused ? 'account.paused' : 'account.resumed', account.id, null, trace)
        })
        return send(getAccount(user, account.id))
      }
      if (resource === 'accounts' && action === 'probe' && method === 'POST') {
        requireRole(user, admins)
        if (account.mode === 'manual') throw err(409, 'This account uses manual handoffs.')
        const result = await provider.probe(account)
        activeSession(sessionHash)
        const verified = result.status === 'ok' && String(result.data.id) === (account.mode === 'meta' ? account.phone_id : account.id)
        transaction(() => writeAudit(user, verified ? 'account.probe_ok' : 'account.probe_failed', account.id, null, trace))
        if (!verified) throw err(409, result.outcome ?? 'Provider returned a different account.')
        return send({ verified: true })
      }
      if (resource === 'accounts' && action === 'capabilities' && method === 'GET') {
        const configured = account.mode !== 'meta' || provider.configured(account)
        return send({ mode: account.mode, paused: Boolean(account.paused), configured,
          capabilities: [
            ...messagingCapabilities.map(([id, name]) => ({ id, name, route: account.mode === 'simulator' ? 'simulator' : 'api',
              available: account.mode !== 'manual' && !account.paused && configured })),
            ...Object.entries(handoffs).map(([id, [name]]) => ({ id, name, route: 'manual',
              available: !account.paused && (id !== 'personal_message' || account.mode !== 'meta'), directChat: directChatHandoffs.has(id) }))
          ] })
      }
      if (resource === 'simulate' && method === 'POST') {
        if (!demo || account.mode !== 'simulator') throw err(404, 'Simulator unavailable.')
        requireRole(user, writers)
        const { phone, text, name } = await readAuthenticatedJson()
        if (!phoneOk(phone) || !stringOk(text, 4096)) throw err(400, 'Enter a valid phone and message.')
        transaction(() => {
          engine.inbound(account, { id: 'sim-in-' + randomUUID(), from: phone, type: 'text',
            text: { body: text }, timestamp: Math.floor(now() / 1000) }, name)
          writeAudit(user, 'simulator.received', account.id, seal('contact', phone), trace)
        })
        return send({ received: true })
      }
      if (resource === 'contacts' || resource === 'conversations') {
        requireRole(user, resource === 'contacts' ? writers : [...writers, 'reviewer'])
        if (method === 'GET' && !id) {
          const q = likePattern((url.searchParams.get('q') ?? '').slice(0, 100))
          const unread = Number(url.searchParams.get('filter') === 'unread')
          const limit = 100
          const before = Number(url.searchParams.get('offset') ?? 0)
          if (!Number.isSafeInteger(before) || before < 0 || before > 100000) throw err(400, 'Invalid contact offset.')
          return send(all(`SELECT * FROM contacts WHERE account=? AND (?=0 OR unread>0)
            AND (phone LIKE ? ESCAPE '!' OR name LIKE ? ESCAPE '!' OR label LIKE ? ESCAPE '!'
              OR (?=1 AND EXISTS(SELECT 1 FROM messages WHERE account=contacts.account AND phone=contacts.phone AND body LIKE ? ESCAPE '!')))
            AND (?=0 OR last_inbound IS NOT NULL OR EXISTS(SELECT 1 FROM messages WHERE account=contacts.account AND phone=contacts.phone))
            ORDER BY MAX(COALESCE(last_inbound,0),updated) DESC, phone LIMIT ? OFFSET ?`,
          account.id, unread, q, q, q, Number(resource === 'conversations'), q, Number(resource === 'conversations'), limit, before))
        }
        if (resource === 'conversations' && method === 'GET' && phoneOk(id)) {
          const contact = engine.contactFor(account.id, id)
          if (!contact) throw err(404, 'Conversation not found.')
          const cursor = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER)
          if (!Number.isSafeInteger(cursor) || cursor < 1) throw err(400, 'Invalid message cursor.')
          const beforeId = url.searchParams.get('beforeId') ?? ''
          if (beforeId.length > 255) throw err(400, 'Invalid message cursor.')
          return send({ contact, messages: all(`SELECT * FROM messages WHERE account=? AND phone=?
            AND (created<? OR (created=? AND id<?)) ORDER BY created DESC,id DESC LIMIT 100`,
          account.id, id, cursor, cursor, beforeId).reverse() })
        }
        if (resource === 'conversations' && method === 'PATCH' && phoneOk(id)) {
          requireRole(user, writers)
          const { unread, state, assignee } = await readAuthenticatedJson()
          if (unread !== undefined && typeof unread !== 'boolean') throw err(400, 'Invalid unread state.')
          if (state !== undefined && !['open', 'resolved', 'archived', 'pinned'].includes(state)) throw err(400, 'Invalid conversation state.')
          const member = typeof assignee === 'string' ? users.get(`${user.workspace}:${assignee}`) : null
          if (assignee !== undefined && assignee !== '' && (!member ||
              !writers.includes(member.role) || (member.accounts && !member.accounts.includes(account.id)))) throw err(400, 'Enter an eligible workspace assignee.')
          const contact = transaction(() => {
            const saved = engine.contactFor(account.id, id)
            if (!saved) throw err(404, 'Conversation not found.')
            run('UPDATE contacts SET unread=?,state=?,assignee=? WHERE account=? AND phone=?',
              unread === undefined ? saved.unread : Number(unread), state ?? saved.state, assignee ?? saved.assignee, account.id, id)
            writeAudit(user, 'conversation.updated', account.id, seal('contact', id), trace)
            return engine.contactFor(account.id, id)
          })
          return send(contact)
        }
        if (resource === 'contacts' && method === 'GET' && phoneOk(id) && action === 'consent') {
          if (!engine.contactFor(account.id, id)) throw err(404, 'Contact not found.')
          return send(all(`SELECT actor,consent,source,effective_at,recorded FROM consent_events
            WHERE account=? AND phone=? ORDER BY seq DESC LIMIT 100`, account.id, id))
        }
        if (resource === 'contacts' && method === 'POST' && !id) {
          requireRole(user, writers)
          const payload = await readAuthenticatedJson()
          const items = payload.contacts ?? [payload]
          if (!Array.isArray(items) || !items.length || items.length > 100) throw err(400, 'Import 1 to 100 contacts per request.')
          transaction(() => {
            for (const item of items) {
              const { phone, name = '', label = '', consent, source } = item ?? {}
              if (!phoneOk(phone) || typeof name !== 'string' || name.length > 100 ||
                  typeof label !== 'string' || label.length > 50 || (consent !== undefined &&
                  (!['opted_in', 'opted_out', 'unknown'].includes(consent) || !stringOk(source, 180)))) {
                throw err(400, 'Check the phone number, name, label and consent evidence.')
              }
              run(`INSERT INTO contacts(workspace,account,phone,name,label,updated) VALUES(?,?,?,?,?,?)
                ON CONFLICT(account,phone) DO UPDATE SET name=excluded.name,label=excluded.label,updated=excluded.updated`,
              user.workspace, account.id, phone, name.trim(), label.trim(), now())
              if (consent !== undefined) engine.recordConsent(account, phone, user.id, consent, source.trim(), trace)
              else writeAudit(user, 'contact.saved', account.id, seal('contact', phone), trace)
            }
          })
          return send({ count: items.length })
        }
      }
      if (resource === 'jobs' || resource === 'approvals') {
        if (method === 'GET' && !id) {
          const state = resource === 'approvals' ? 'awaiting_approval' : url.searchParams.get('status') ?? ''
          const offset = Number(url.searchParams.get('offset') ?? 0)
          if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) throw err(400, 'Invalid job offset.')
          return send(all(`SELECT * FROM jobs WHERE account=? AND (?='' OR status=?)
            ORDER BY created DESC,id LIMIT 100 OFFSET ?`, account.id, state, state, offset).map(job => presentJob(job, user)))
        }
        if (resource === 'jobs' && method === 'POST' && !id) {
          requireRole(user, writers)
          const body = await readAuthenticatedJson()
          const key = req.headers['idempotency-key']
          const job = transaction(() => engine.insertJob(user.id, getAccount(user, account.id), body, key, trace))
          return send(presentJob(job, user), 201)
        }
      }
      if (resource === 'media') {
        requireRole(user, writers)
        if (method === 'GET') return send(all('SELECT id,kind,filename,mime,created FROM media WHERE account=? ORDER BY created DESC LIMIT 100', account.id))
        if (method === 'POST') {
          requireRole(user, writers)
          if (account.mode === 'manual' || account.paused || settings().stopped) throw err(409, 'Media upload is unavailable for this account.')
          const mime = req.headers['content-type']
          const spec = Object.hasOwn(mimeTypes, mime) ? mimeTypes[mime] : null
          const filename = url.searchParams.get('name')
          if (!spec || !stringOk(filename, 150) || /[/\\\x00-\x1f]/.test(filename)) throw err(400, 'Choose a JPEG, PNG, PDF or MP4 file with a valid filename.')
          if (activeUploads >= 2) throw err(429, 'Too many concurrent uploads. Try again shortly.')
          activeUploads++
          try {
            const bytes = await readBody(req, spec.size * 1024 * 1024)
            const magic = Buffer.from(spec.signature, 'hex')
            if (!bytes.subarray(spec.offset ?? 0, (spec.offset ?? 0) + magic.length).equals(magic)) throw err(400, 'File signature does not match the selected type.')
            if (account.mode === 'meta') {
              if (!env.MEDIA_SCANNER) throw err(503, 'Configure a media scanner before sending files to Meta.')
              await scanFile(env.MEDIA_SCANNER, bytes)
            }
            activeSession(sessionHash)
            if (settings().stopped || getAccount(user, account.id).paused) throw err(409, 'Media upload is paused.')
            const localId = randomUUID()
            const result = await provider.upload(account, { filename, mime, bytes, localId })
            activeSession(sessionHash)
            if (result.status !== 'ok' || !stringOk(result.data?.id, 255)) throw err(502, result.outcome ?? 'Media upload could not be verified.')
            transaction(() => {
              run('INSERT INTO media VALUES(?,?,?,?,?,?,?)', localId, account.id, result.data.id, spec.kind, filename, mime, now())
              writeAudit(user, 'media.uploaded', account.id, localId, trace)
            })
            return send({ id: localId, kind: spec.kind }, 201)
          } finally {
            activeUploads--
          }
        }
        if (method === 'DELETE' && uuidOk(id)) {
          requireRole(user, admins)
          transaction(() => {
            if (!run('DELETE FROM media WHERE account=? AND id=?', account.id, id).changes) throw err(404, 'Media record not found.')
            writeAudit(user, 'media.removed', account.id, id, trace)
          })
          return send({ ok: true })
        }
      }
      if (resource === 'templates') {
        requireRole(user, writers)
        if (method === 'GET') return send(all('SELECT * FROM templates WHERE account=? ORDER BY name,locale LIMIT 100', account.id))
        if (method === 'POST' || method === 'DELETE') {
          requireRole(user, admins)
          const { name, locale, preview, variables } = await readAuthenticatedJson()
          if (!templateNameOk(name) || !localeOk(locale)) throw err(400, 'Enter a template name and locale.')
          if (method === 'POST') {
            if (!stringOk(preview, 4096) || !Number.isInteger(variables) || variables < 0 || variables > 20) {
              throw err(400, 'Enter the template body and 0 to 20 variables.')
            }
            const positions = new Set([...preview.matchAll(/\{\{([^}]+)\}\}/g)].map(match => match[1]))
            if (positions.size !== variables || [...positions].some(value => !/^[1-9]\d*$/.test(value) || Number(value) > variables)) {
              throw err(400, 'Use numbered body placeholders matching the variable count.')
            }
          }
          transaction(() => {
            // A registered version is immutable. Remove a retired template before replacing it.
            if (method === 'POST') {
              const existing = get('SELECT 1 FROM templates WHERE account=? AND name=? AND locale=?', account.id, name, locale)
              if (existing) throw err(409, 'Remove the active template before registering a new version.')
              run('INSERT INTO templates VALUES(?,?,?,?,?)', account.id, name, locale, preview, variables)
            } else {
              run('DELETE FROM templates WHERE account=? AND name=? AND locale=?', account.id, name, locale)
              for (const job of all("SELECT * FROM jobs WHERE account=? AND status IN ('awaiting_approval','queued','rate_limited')", account.id)) {
                const draft = JSON.parse(job.payload).action
                if (draft?.kind === 'template' && draft.template === name && draft.locale === locale) {
                  engine.updateStatus(job, 'cancelled', 'Registered template retired', user.id, trace)
                }
              }
            }
            writeAudit(user, method === 'POST' ? 'template.registered' : 'template.retired', account.id, name, trace)
          })
          return send({ ok: true })
        }
      }
      if (resource === 'assistant' && method === 'POST') {
        requireRole(user, writers)
        const { command, useModel } = await readAuthenticatedJson()
        if (useModel !== undefined && typeof useModel !== 'boolean') throw err(400, 'Choose whether to use drafting assistance.')
        const proposed = await planner.plan(command, useModel)
        activeSession(sessionHash)
        engine.requireEligible(getAccount(user, account.id), proposed)
        return send({ proposed })
      }
      if (resource === 'workflows') {
        requireRole(user, writers)
        const present = row => ({ ...row, definition: JSON.parse(row.definition) })
        if (method === 'GET') return send(all('SELECT * FROM workflows WHERE account=? ORDER BY id,version DESC LIMIT 100', account.id).map(present))
        if (method === 'POST') {
          const { name, keyword, response, sample } = await readAuthenticatedJson()
          if (action === 'test' || id === 'test') {
            if (!stringOk(keyword, 128) || typeof sample !== 'string' || sample.length > 4096) throw err(400, 'Enter a keyword and valid sample text.')
            return send({ matched: sample.toLowerCase().includes(keyword.trim().toLowerCase()) })
          }
          if (!stringOk(name, 100) || !stringOk(keyword, 128) || !stringOk(response, 4096)) throw err(400, 'Enter a name, keyword and draft reply.')
          const row = transaction(() => {
            const latest = id ? get('SELECT * FROM workflows WHERE account=? AND id=? ORDER BY version DESC LIMIT 1', account.id, id) : null
            if (id && !latest) throw err(404, 'Workflow not found.')
            const key = latest?.id ?? randomUUID()
            const version = (latest?.version ?? 0) + 1
            run("INSERT INTO workflows VALUES(?,?,?,?,?,'draft')", key, version, account.id, name.trim(),
              json({ keyword: keyword.trim(), response: response.trim() }))
            writeAudit(user, 'workflow.versioned', account.id, `${key}@${version}`, trace)
            return get('SELECT * FROM workflows WHERE id=? AND version=?', key, version)
          })
          return send(present(row), 201)
        }
        if (method === 'PATCH' && id) {
          requireRole(user, admins)
          const { version, status } = await readAuthenticatedJson()
          if (!Number.isInteger(version) || !['published', 'paused'].includes(status)) throw err(400, 'Choose a version and workflow state.')
          transaction(() => {
            const row = get('SELECT * FROM workflows WHERE id=? AND version=? AND account=?', id, version, account.id)
            if (!row) throw err(404, 'Workflow version not found.')
            if (status === 'paused' && row.status !== 'published') throw err(409, 'Only a published version can be paused.')
            if (status === 'published') run("UPDATE workflows SET status='paused' WHERE id=? AND status='published'", id)
            run('UPDATE workflows SET status=? WHERE id=? AND version=?', status, id, version)
            writeAudit(user, `workflow.${status}`, account.id, `${id}@${version}`, trace)
          })
          return send({ ok: true })
        }
      }

      if (resource === 'reports' && method === 'GET') {
        requireRole(user, auditors)
        const start = url.searchParams.has('from') ? Date.parse(url.searchParams.get('from')) : now() - 30 * day
        const end = url.searchParams.has('to') ? Date.parse(url.searchParams.get('to')) : now()
        if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) throw err(400, 'Enter an increasing date range.')
        const counts = all('SELECT status,COUNT(*) AS count FROM jobs WHERE account=? AND created>=? AND created<? GROUP BY status',
          account.id, start, end)
        const deliveries = all("SELECT state,COUNT(*) AS count FROM messages WHERE account=? AND direction='outbound' AND created>=? AND created<? GROUP BY state",
          account.id, start, end)
        if (id === 'export') {
          res.setHeader('Content-Disposition', 'attachment; filename="reports.csv"')
          return respond(res, 200, 'category,state,count\n' + [
            ...counts.map(row => `job,${row.status},${row.count}`), ...deliveries.map(row => `delivery,${row.state},${row.count}`)
          ].join('\n'), 'text/csv; charset=utf-8')
        }
        return send({ counts, deliveries, asOf: now(), start, end })
      }
      if (resource === 'overview' && method === 'GET') {
        const countStatus = status => get('SELECT COUNT(*) AS count FROM jobs WHERE account=? AND status=?', account.id, status).count
        return send({ approvals: countStatus('awaiting_approval'), queued: countStatus('queued') + countStatus('rate_limited'),
          delivered: countStatus('succeeded') - get("SELECT COUNT(*) AS count FROM jobs WHERE account=? AND status='succeeded' AND provider_id IS NULL", account.id).count,
          failed: countStatus('failed') + countStatus('uncertain'), recent: all('SELECT * FROM jobs WHERE account=? ORDER BY created DESC,id LIMIT 6',
            account.id).map(job => presentJob(job, user)), ...settings() })
      }
      throw err(404, 'API route not found.')
    } catch (error) {
      const status = Number.isInteger(error.code) && error.code >= 400 && error.code <= 599 ? error.code : 500
      if (status === 500) console.error('Request failed', trace, error.name, error.code)
      if (!res.headersSent) respond(res, status, { error: status === 500 ? 'Request failed. Use the reference ID to investigate.' : error.message, trace })
    }
  }

  const server = createServer({ headersTimeout: 10000, requestTimeout: 35000,
    connectionsCheckingInterval: 1000, keepAliveTimeout: 5000, maxHeaderSize: 8192 }, handle)
  server.maxRequestsPerSocket = 500
  let work
  const startWorker = () => {
    if (work) return
    work = setInterval(async () => {
      try {
        engine.releaseRateLimits()
        await engine.tick()
      } catch (error) {
        console.error('Worker exception', error.name, error.code)
      }
    }, 700)
    work.unref()
  }
  server.on('close', () => clearInterval(work))
  return { server, store, engine, startWorker }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = createApp()
  const host = process.env.HOST ?? '127.0.0.1'
  const port = Number(process.env.PORT ?? 3000)
  app.server.listen(port, host, () => console.log(`WhatsApp Automation OS listening on ${host}:${port}`))
  app.startWorker()
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => app.server.close())
}
