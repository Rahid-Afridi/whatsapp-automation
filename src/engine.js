import { randomUUID } from 'node:crypto'
import { digest, json, now } from './store.js'
import { directChatHandoffs, handoffs } from './capabilities.js'

export const hour = 3600000
export const day = 24 * hour
export const mediaKinds = ['image', 'video', 'audio', 'document']
export const phoneOk = value => typeof value === 'string' && /^[1-9]\d{6,14}$/.test(value)
export const templateNameOk = value => typeof value === 'string' && /^[a-z0-9_]{1,100}$/.test(value)
export const localeOk = value => typeof value === 'string' && /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(value)
export const stringOk = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max
export const idOk = value => typeof value === 'string' && /^[\w.-]{1,100}$/.test(value)
export const uuidOk = value => typeof value === 'string' && /^[\da-f-]{36}$/.test(value)
export const err = (code, message) => Object.assign(new Error(message), { code })
const weights = { accepted: 0, sent: 1, failed: 2, delivered: 3, read: 4 }
const knownReceipt = state => ['sent', 'failed', 'delivered', 'read'].includes(state)

function parseDate(value, label) {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw err(400, `${label} requires an ISO 8601 timestamp with an offset.`)
  }
  return Date.parse(value)
}

export function validateAction(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw err(400, 'Enter an action.')
  const { kind, phone, text, template, locale, variables = [], reply, media, operation, target,
    options, button, emoji, latitude, longitude, name } = input
  if (kind === 'manual') {
    if (!Object.hasOwn(handoffs, operation) || !stringOk(target, 160) || !stringOk(text, 1024)) {
      throw err(400, 'Choose a manual operation and enter the target and instructions.')
    }
    if ((operation === 'personal_message' || phone !== undefined) && (!directChatHandoffs.has(operation) || !phoneOk(phone))) {
      throw err(400, 'Enter the target’s international number for this direct chat.')
    }
    return { kind, operation, target: target.trim(), text: text.trim(), guidance: handoffs[operation][1], ...(phone ? { phone } : {}) }
  }
  if (!phoneOk(phone)) throw err(400, 'Enter the international phone number using digits only.')
  if (reply && !stringOk(reply, 255)) throw err(400, 'Invalid quoted message ID.')
  const base = { kind, phone, ...(reply ? { reply } : {}) }
  if (kind === 'text' && stringOk(text, 4096)) return { ...base, text: text.trim() }
  if (kind === 'template' && templateNameOk(template) && localeOk(locale) &&
      Array.isArray(variables) && variables.length <= 20 && variables.every(value => stringOk(value, 512))) {
    return { ...base, template, locale, variables }
  }
  if (mediaKinds.includes(kind) && uuidOk(media)) return { ...base, media }
  if (kind === 'reaction' && reply && ['👍', '❤️', '😂', '😮', '😢', '🙏', ''].includes(emoji)) return { ...base, emoji }
  if (kind === 'location' && !reply && Number.isFinite(latitude) && Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && (name === undefined || stringOk(name, 100))) {
    return { ...base, latitude, longitude, ...(name ? { name: name.trim() } : {}) }
  }
  if (['buttons', 'list'].includes(kind) && !reply && stringOk(text, 1024) && Array.isArray(options) &&
      options.length > 0 && options.length <= (kind === 'buttons' ? 3 : 10) &&
      options.every(option => stringOk(option, kind === 'buttons' ? 20 : 24)) &&
      new Set(options.map(option => option.trim().toLowerCase())).size === options.length &&
      (kind !== 'list' || stringOk(button, 20))) {
    return { ...base, text: text.trim(), options: options.map(option => option.trim()), ...(kind === 'list' ? { button: button.trim() } : {}) }
  }
  throw err(400, 'Enter valid action content and choose a supported message type.')
}

export function createEngine(store, provider, canDispatch) {
  const { get, all, run, audit, transaction, seal } = store
  const approvalHash = (job, reviewer, approvalExpires) => seal('approval',
    json([job.id, job.workspace, job.account, job.actor, job.payload, job.due, job.expires, reviewer, approvalExpires]))
  const accountFor = job => get('SELECT * FROM accounts WHERE workspace=? AND id=?', job.workspace, job.account)
  const jobFor = id => get('SELECT * FROM jobs WHERE id=?', id)
  const contactFor = (account, phone) => get('SELECT * FROM contacts WHERE account=? AND phone=?', account, phone)

  function requireEligible(account, action) {
    if (account.paused) throw err(409, 'The account is paused.')
    if (action.kind === 'manual') {
      if (action.operation === 'personal_message') {
        if (account.mode === 'meta') throw err(409, 'Choose a separately configured personal handoff account.')
        if (contactFor(account.id, action.phone)?.consent !== 'opted_in') throw err(409, 'The recipient needs an active recorded opt-in.')
      }
      return
    }
    if (account.mode === 'manual') throw err(409, 'Choose a messaging account or create a manual handoff.')
    if (account.mode === 'meta' && !provider.configured(account)) throw err(409, 'Configure the trusted Meta account binding, Graph version and token first.')
    const contact = contactFor(account.id, action.phone)
    if (contact?.consent !== 'opted_in') throw err(409, 'The recipient needs an active recorded opt-in.')
    if (action.reply) {
      const message = get('SELECT id,kind FROM messages WHERE account=? AND phone=? AND id=?', account.id, action.phone, action.reply)
      if (!message || (action.kind === 'reaction' && ['reaction', 'unsupported'].includes(message.kind))) {
        throw err(409, 'The reference message is unavailable for this action in the selected conversation.')
      }
    }
    if (action.kind === 'template') {
      const template = get('SELECT * FROM templates WHERE account=? AND name=? AND locale=?', account.id, action.template, action.locale)
      if (!template || template.variables !== action.variables.length) throw err(409, 'Use a registered approved template and its exact variable count.')
      return
    }
    if (!contact.last_inbound || contact.last_inbound + day <= now()) throw err(409, 'The 24-hour service window has closed. Use an approved template.')
    if (mediaKinds.includes(action.kind) && !get('SELECT id FROM media WHERE account=? AND kind=? AND id=?', account.id, action.kind, action.media)) {
      throw err(409, 'This media asset is unavailable for the selected account and type.')
    }
  }

  function insertJob(actor, account, input, key, trace) {
    if (!stringOk(key, 100)) throw err(400, 'Supply an Idempotency-Key header of up to 100 characters.')
    const action = validateAction(input.action)
    if (action.kind === 'template') {
      const record = get('SELECT preview FROM templates WHERE account=? AND name=? AND locale=?', account.id, action.template, action.locale)
      if (record) action.preview = record.preview
    }
    const timezone = input.timezone ?? 'UTC'
    if (!stringOk(timezone, 128)) throw err(400, 'Choose an IANA time zone.')
    try { new Intl.DateTimeFormat('en', { timeZone: timezone }) } catch { throw err(400, 'Choose an IANA time zone.') }
    const requestHash = digest(json([account.id, validateAction(input.action), input.due ?? null, input.expires ?? null, timezone]))
    const existing = get('SELECT * FROM jobs WHERE workspace=? AND actor=? AND idempotency=?', account.workspace, actor, key)
    if (existing) {
      if (existing.request_hash !== requestHash) throw err(409, 'This idempotency key is already bound to another request.')
      return existing
    }
    const current = now()
    const due = input.due == null ? current : parseDate(input.due, 'Schedule')
    const expires = input.expires == null ? Math.max(current, due) + hour : parseDate(input.expires, 'Expiry')
    if (due < current - 60000 || expires <= Math.max(current, due) || expires > current + 30 * day) {
      throw err(400, 'Schedule within the next 30 days and choose an expiry after the scheduled time.')
    }
    if (get('SELECT stopped FROM settings WHERE workspace=?', account.workspace)?.stopped) throw err(409, 'Emergency stop is active.')
    requireEligible(account, action)
    const id = randomUUID()
    run(`INSERT INTO jobs(id,workspace,account,actor,idempotency,request_hash,payload,status,due,expires,created,updated)
      VALUES(?,?,?,?,?,?,?,'awaiting_approval',?,?,?,?)`,
    id, account.workspace, account.id, actor, key, requestHash, json({ action, timezone }), due, expires, current, current)
    audit(account.workspace, actor, 'job.submitted', { account: account.id, target: id, trace })
    return jobFor(id)
  }

  function updateStatus(job, status, reason, actor, trace = null) {
    run('UPDATE jobs SET status=?, outcome=?, updated=? WHERE id=?', status, reason, now(), job.id)
    audit(job.workspace, actor, `job.${status}`, { account: job.account, target: job.id, trace })
  }

  function decide(job, actor, decision, trace) {
    if (job.actor === actor) throw err(403, 'A different user must review this action.')
    if (job.status !== 'awaiting_approval' || job.expires <= now()) throw err(409, 'This action is no longer open for review.')
    if (decision === 'approve') {
      const account = accountFor(job)
      if (get('SELECT stopped FROM settings WHERE workspace=?', job.workspace)?.stopped) throw err(409, 'Emergency stop is active.')
      requireEligible(account, JSON.parse(job.payload).action)
      const expires = Math.min(job.expires, now() + 7 * day)
      if (expires <= job.due) throw err(409, 'Approve no more than seven days before dispatch.')
      run('UPDATE jobs SET approval_hash=?, reviewer=?, approval_expires=? WHERE id=?', approvalHash(job, actor, expires), actor, expires, job.id)
      updateStatus(job, 'queued', 'Approved', actor, trace)
    } else if (['reject', 'revise'].includes(decision)) {
      run('UPDATE jobs SET reviewer=? WHERE id=?', actor, job.id)
      updateStatus(job, 'rejected', decision === 'revise' ? 'Revision requested. Submit a new action.' : 'Rejected', actor, trace)
    } else {
      throw err(400, 'Choose approve, reject or request revision.')
    }
    return jobFor(job.id)
  }

  function recordReceipt(account, status) {
    const { id, status: state, biz_opaque_callback_data: opaque, recipient_id: recipient } = status
    const eventAt = Number(status.timestamp) * 1000
    if (!stringOk(id, 255) || !phoneOk(recipient) || !knownReceipt(state) || !Number.isSafeInteger(eventAt) ||
        eventAt <= 0 || eventAt > now() + 300000) return
    const job = get('SELECT * FROM jobs WHERE account=? AND provider_id=?', account.id, id) ??
      (uuidOk(opaque) ? get(`SELECT * FROM jobs WHERE account=? AND id=? AND provider_id IS NULL
        AND status IN ('running','uncertain')`, account.id, opaque) : null)
    if (job && recipient !== JSON.parse(job.payload).action?.phone) return
    const inserted = run('INSERT OR IGNORE INTO receipts VALUES(?,?,?,?,?)', account.id, id, state, eventAt, recipient)
    if (!inserted.changes || !job) return
    applyReceipt(account, job, id, state)
  }

  function applyReceipt(account, job, id, state) {
    const action = JSON.parse(job.payload).action
    if (!action?.phone) return
    const current = get('SELECT state FROM messages WHERE account=? AND id=?', account.id, id)?.state
    if (current && (weights[current] ?? -1) >= weights[state]) return
    run('UPDATE jobs SET provider_id=? WHERE id=?', id, job.id)
    const body = action.text ?? action.preview ?? action.template ??
      (action.kind === 'reaction' ? (action.emoji ? 'Reacted with ' + action.emoji : 'Removed reaction') :
        action.kind === 'location' ? [action.name, action.latitude + ', ' + action.longitude].filter(Boolean).join(' · ') : action.kind)
    run(`INSERT INTO messages VALUES(?,?,?,'outbound',?,?,?,?)
      ON CONFLICT(account,id) DO UPDATE SET state=excluded.state`, account.id, id, action.phone, action.kind, body, state, now())
    const status = state === 'failed' ? 'failed' : weights[state] >= weights.delivered ? 'succeeded' : 'verifying'
    updateStatus(job, status, `Delivery: ${state}`, 'provider')
  }

  function recordConsent(account, phone, actor, consent, source, trace, effectiveAt = now()) {
    const recorded = now()
    const latest = get('SELECT effective_at FROM consent_events WHERE account=? AND phone=? ORDER BY seq DESC LIMIT 1', account.id, phone)
    if (actor === 'provider' && latest?.effective_at >= effectiveAt + 1000) return false
    const eventTime = Math.min(effectiveAt, recorded)
    run('INSERT INTO consent_events(account,phone,actor,consent,source,effective_at,recorded) VALUES(?,?,?,?,?,?,?)',
      account.id, phone, actor, consent, source, eventTime, recorded)
    run('UPDATE contacts SET consent=?,source=?,updated=? WHERE account=? AND phone=?',
      consent, source, recorded, account.id, phone)
    audit(account.workspace, actor, `contact.${consent}`, { account: account.id, target: seal('contact', phone), trace })
    return true
  }

  function inbound(account, message, profile = '') {
    const { id, from: phone, type } = message
    const timestamp = Number(message.timestamp) * 1000
    if (!stringOk(id, 255) || !phoneOk(phone) || !Number.isSafeInteger(timestamp) || timestamp <= 0 ||
        timestamp + day * 30 < now() || timestamp > now() + 300000) return
    const selection = type === 'interactive' && (message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title)
    const kind = ['text', 'reaction', 'location', 'interactive', ...mediaKinds].includes(type) ? type : 'unsupported'
    let body = ''
    if (kind === 'text' && typeof message.text?.body === 'string') body = message.text.body.slice(0, 4096)
    if (kind === 'interactive' && stringOk(selection, 100)) body = selection
    if (kind === 'reaction' && stringOk(message.reaction?.emoji, 32)) body = message.reaction.emoji
    if (kind === 'location' && Number.isFinite(message.location?.latitude) && Number.isFinite(message.location?.longitude)) {
      body = message.location.latitude + ', ' + message.location.longitude
    }
    const stored = run("INSERT OR IGNORE INTO messages VALUES(?,?,?,'inbound',?,?,'received',?)",
      account.id, id, phone, kind, body, timestamp)
    if (!stored.changes) return
    const windowEvent = !['reaction', 'unsupported'].includes(kind) ? Math.min(timestamp, now()) : null
    run(`INSERT INTO contacts(workspace,account,phone,name,updated,last_inbound,unread)
      VALUES(?,?,?,?,?,?,1) ON CONFLICT(account,phone) DO UPDATE SET
      last_inbound=CASE WHEN excluded.last_inbound IS NULL THEN last_inbound
        ELSE MAX(COALESCE(last_inbound,0),excluded.last_inbound) END, unread=unread+1`,
    account.workspace, account.id, phone, typeof profile === 'string' ? profile.slice(0, 100) : '', now(), windowEvent)
    if (['text', 'interactive'].includes(kind) && /^(?:stop|unsubscribe|opt[ -]?out)$/i.test(body.trim())) {
      recordConsent(account, phone, 'provider', 'opted_out', 'Inbound opt-out', null, timestamp)
      return
    }
    if (!['text', 'interactive'].includes(kind) || !body || timestamp + day <= now()) return
    const versions = all("SELECT * FROM workflows WHERE account=? AND status='published'", account.id)
    for (const workflow of versions) {
      const { keyword, response } = JSON.parse(workflow.definition)
      if (!body.toLowerCase().includes(keyword.toLowerCase())) continue
      try {
        insertJob(`workflow:${workflow.id}@${workflow.version}`, account,
          { action: { kind: 'text', phone, text: response } }, digest(json([id, workflow.id, workflow.version])), null)
      } catch (error) {
        if (error.code !== 409) throw error
        audit(account.workspace, 'system', 'workflow.policy_blocked', { account: account.id, target: workflow.id })
      }
    }
  }

  function requireDispatch(job, account, action) {
    if (job.expires <= now() || job.approval_expires <= now() || job.approval_hash !== approvalHash(job, job.reviewer, job.approval_expires)) {
      throw err(409, 'Approval expired or payload changed.')
    }
    if (!canDispatch(job)) throw err(409, 'The requester or reviewer no longer has permission.')
    requireEligible(account, action)
  }

  let ticking = false
  let lastRetention = 0
  async function tick() {
    if (ticking) return
    ticking = true
    try {
      const claim = transaction(() => {
        const current = now()
        for (const job of all("SELECT * FROM jobs WHERE status='running' AND updated<? LIMIT 100", current - 60000)) {
          updateStatus(job, 'uncertain', 'Dispatch interrupted. Await provider evidence.', 'worker')
          run("UPDATE attempts SET ended=?, outcome='Interrupted' WHERE job=? AND number=?", current, job.id, job.attempt)
        }
        for (const job of all("SELECT * FROM jobs WHERE status IN ('queued','awaiting_approval','manual_ready','rate_limited') AND expires<=? LIMIT 100", current)) {
          updateStatus(job, 'failed', 'Action expired', 'worker')
        }
        for (const job of all("SELECT * FROM jobs WHERE status='verifying' AND updated<? LIMIT 100", current - day)) {
          updateStatus(job, 'uncertain', 'Delivery acknowledgement missing', 'worker')
        }
        if (current - lastRetention >= hour) {
          for (const setting of all('SELECT * FROM settings')) {
            const cutoff = current - setting.retention_days * day
            for (const table of ['messages', 'receipts', 'media']) {
              const field = table === 'receipts' ? 'event_at' : 'created'
              run(`DELETE FROM ${table} WHERE ${field}<? AND account IN (SELECT id FROM accounts WHERE workspace=?)`, cutoff, setting.workspace)
            }
            run("UPDATE jobs SET payload='{}' WHERE workspace=? AND created<? AND status IN ('succeeded','failed','cancelled','rejected','uncertain') AND payload!='{}'",
              setting.workspace, cutoff)
          }
          run('DELETE FROM sessions WHERE expires <= ?', current)
          run('DELETE FROM login_limits WHERE until <= ?', current)
          run('DELETE FROM used_totp WHERE step < ?', Math.floor(current / 30000) - 3)
          lastRetention = current
        }
        const job = get(`SELECT jobs.* FROM jobs JOIN settings ON settings.workspace=jobs.workspace
          LEFT JOIN jobs AS active ON active.account=jobs.account AND active.status='running'
          WHERE jobs.status='queued' AND jobs.due<=? AND settings.stopped=0 AND active.id IS NULL
          ORDER BY jobs.due,jobs.id LIMIT 1`, current)
        if (!job) return null
        const account = accountFor(job)
        const { action } = JSON.parse(job.payload)
        try {
          requireDispatch(job, account, action)
        } catch (error) {
          if (error.code !== 409) throw error
          updateStatus(job, 'failed', error.message, 'worker')
          return null
        }
        if (action.kind === 'manual') {
          updateStatus(job, 'manual_ready', 'Awaiting operator evidence', 'worker')
          return null
        }
        job.attempt++
        run('UPDATE jobs SET attempt=? WHERE id=?', job.attempt, job.id)
        run('INSERT INTO attempts(job,number,started) VALUES(?,?,?)', job.id, job.attempt, current)
        updateStatus(job, 'running', 'Dispatch started', 'worker')
        const media = action.media ? get('SELECT * FROM media WHERE account=? AND id=?', account.id, action.media) : null
        return { job, account, action, media }
      })
      if (!claim) return
      const { job, account, action, media } = claim
      let result
      if (action.kind === 'template') {
        const verified = await provider.verifyTemplate(account, action)
        if (verified.status !== 'ok') result = verified
        else {
          const current = jobFor(job.id)
          if (current.status !== 'running') return
          if (get('SELECT stopped FROM settings WHERE workspace=?', job.workspace).stopped) {
            result = { status: 'failed', outcome: 'Workspace paused before dispatch' }
          } else {
            try {
              requireDispatch(current, accountFor(job), action)
            } catch (error) {
              if (error.code !== 409) throw error
              result = { status: 'failed', outcome: error.message }
            }
          }
        }
      }
      result ??= await provider.send(account, job, action, media)
      transaction(() => {
        run('UPDATE attempts SET ended=?, outcome=? WHERE job=? AND number=?', now(), result.outcome, job.id, job.attempt)
        const current = jobFor(job.id)
        if (current.status !== 'running') return
        if (result.status === 'retry') {
          const next = now() + Math.max(result.delay, 30000 * 2 ** (job.attempt - 1))
          if (job.attempt < 4 && next < Math.min(job.expires, job.approval_expires)) {
            // Keep the approved due time intact. The attempt timestamp supplies the backoff.
            run('UPDATE attempts SET retry_at=? WHERE job=? AND number=?', next, job.id, job.attempt)
            updateStatus(job, 'rate_limited', result.outcome, 'worker')
            return
          }
          updateStatus(job, 'failed', 'Provider rate limit exhausted', 'worker')
          return
        }
        if (result.providerId) {
          applyReceipt(account, current, result.providerId, 'accepted')
          const receipts = all('SELECT state FROM receipts WHERE account=? AND provider_id=? AND recipient=? ORDER BY event_at',
            account.id, result.providerId, action.phone)
          for (const receipt of receipts) applyReceipt(account, current, result.providerId, receipt.state)
          if (account.mode === 'simulator') recordReceipt(account,
            { id: result.providerId, status: 'delivered', recipient_id: action.phone, timestamp: Math.floor(now() / 1000) })
        } else {
          updateStatus(job, result.status, result.outcome, 'worker')
        }
      })
    } finally {
      ticking = false
    }
  }

  function releaseRateLimits() {
    transaction(() => {
      for (const job of all(`SELECT jobs.* FROM jobs JOIN attempts ON attempts.job=jobs.id AND attempts.number=jobs.attempt
        WHERE jobs.status='rate_limited' AND attempts.retry_at<=? LIMIT 100`, now())) {
        updateStatus(job, 'queued', 'Rate limit wait completed', 'worker')
      }
    })
  }

  return { accountFor, contactFor, jobFor, requireEligible, requireDispatch, insertJob, decide, updateStatus, recordReceipt, recordConsent, inbound, tick, releaseRateLimits }
}
