import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/server.js'
import { hashPassword, totpStep } from '../src/auth.js'
import { digest, json } from '../src/store.js'

const account = 'demo-business'
const businessId = '98765432'
const phone = '15550102030'
const secret = 'simulator-webhook-secret'
const action = { kind: 'text', phone, text: 'Your appointment is confirmed.' }

async function fixture(t, options = {}) {
  const app = createApp({ database: ':memory:', env: {}, ...options })
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => app.server.close(resolve))
    app.store.db.close()
  })
  const base = 'http://127.0.0.1:' + app.server.address().port
  async function call(path, { method = 'GET', body, raw, cookie, headers = {} } = {}) {
    const response = await fetch(base + path, { method, redirect: 'manual', headers: {
      ...(options.env?.APP_ORIGIN ? { Origin: options.env.APP_ORIGIN } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}), ...headers
    }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) })
    const data = response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text()
    return { response, data, status: response.status }
  }
  async function login(username, workspace = 'demo', password = 'local-demo-password', code) {
    const result = await call('/v1/login', { method: 'POST', body: { username, workspace, password, code } })
    assert.equal(result.status, 200, JSON.stringify(result.data))
    const cookie = result.response.headers.get('set-cookie').split(';')[0]
    return (path, config) => call(path, { cookie, ...config })
  }
  return { ...app, call, login }
}

const scoped = (resource, id = account) => '/v1/' + resource + '?account=' + id
const write = (body, headers) => ({ method: 'POST', body, headers })
const submit = (client, payload = action, key = 'unique', id = account, extra = {}) =>
  client(scoped('jobs', id), write({ action: payload, ...extra }, { 'Idempotency-Key': key }))
const approve = (client, job, decision = 'approve') => client('/v1/approvals/' + job.id + '/decision', write({ decision }))

function event(value, phoneId = '15550000000') {
  return { object: 'whatsapp_business_account', entry: [{ id: businessId, changes: [{
    field: 'messages', value: { metadata: { phone_number_id: phoneId }, ...value }
  }] }] }
}
const incoming = (id, text, timestamp = Math.floor(Date.now() / 1000)) =>
  ({ id, from: phone, timestamp, type: 'text', text: { body: text } })
async function postEvent(client, value, key = secret, phoneId) {
  const raw = json(event(value, phoneId))
  return client('/v1/webhooks/meta', { method: 'POST', raw,
    headers: { 'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', key).update(raw).digest('hex') } })
}

test('separate review, idempotent submission, delivery, attempts and append-only audit', async t => {
  const { call, login, engine, store } = await fixture(t)
  assert.equal((await call(scoped('jobs'))).status, 401)
  const owner = await login('owner')
  const reviewer = await login('reviewer')
  const first = await submit(owner)
  assert.equal(first.status, 201)
  assert.equal(first.data.status, 'awaiting_approval')
  assert.equal((await submit(owner)).data.id, first.data.id)
  assert.equal((await submit(owner, { ...action, text: 'Changed draft' })).status, 409)
  assert.equal((await submit(reviewer)).status, 403)
  assert.equal((await approve(owner, first.data)).status, 403)
  assert.equal((await approve(reviewer, first.data)).data.status, 'queued')
  await Promise.all([engine.tick(), engine.tick()])
  const detail = await owner('/v1/jobs/' + first.data.id)
  assert.equal(detail.data.status, 'succeeded')
  assert.equal(detail.data.attempts.length, 1)
  const thread = await owner(scoped('conversations/' + phone))
  assert.equal(thread.data.messages.filter(item => item.direction === 'outbound').length, 1)
  assert.equal(thread.data.messages.at(-1).state, 'delivered')
  const rows = store.all("SELECT * FROM audit WHERE workspace='demo' ORDER BY seq")
  let previous = ''
  for (const row of rows) {
    assert.equal(row.previous, previous)
    assert.equal(row.hash, digest(json([row.workspace, row.actor, row.account, row.event, row.target, row.trace, row.created, previous])))
    previous = row.hash
  }
  assert.throws(() => store.run('DELETE FROM audit'), /append only/)
})

test('signed events are deduplicated, STOP suppresses queued sends, and old inbound closes the service window', async t => {
  const { call, login, engine, store } = await fixture(t)
  const operator = await login('operator')
  const reviewer = await login('reviewer')
  const owner = await login('owner')
  assert.equal((await call('/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=simulator-verify&hub.challenge=1729')).data, '1729')
  const item = incoming('event-1', 'This is an inbound test')
  assert.equal((await postEvent(call, { messages: [item] }, 'wrong-secret')).status, 403)
  assert.equal((await postEvent(call, { messages: [item] })).status, 200)
  assert.equal((await postEvent(call, { messages: [item] })).status, 200)
  assert.equal(store.get("SELECT COUNT(*) AS n FROM messages WHERE id='event-1'").n, 1)
  const first = (await submit(operator)).data
  assert.equal((await approve(reviewer, first)).status, 200)
  assert.equal((await postEvent(call, { messages: [incoming('event-2', 'STOP')] })).status, 200)
  await engine.tick()
  assert.match((await owner('/v1/jobs/' + first.id)).data.outcome, /opt-in/)
  const contacts = await operator(scoped('contacts'))
  assert.equal(contacts.data.find(entry => entry.phone === phone).consent, 'opted_out')
  assert.equal((await operator(scoped('contacts'), write({ phone, consent: 'opted_in', source: 'Written confirmation' }))).status, 200)
  store.run('UPDATE contacts SET last_inbound=? WHERE account=? AND phone=?', Date.now() - 25 * 3600000, account, phone)
  assert.equal((await submit(operator, action, 'old-window')).status, 409)
  const template = { kind: 'template', phone, template: 'appointment_reminder', locale: 'en_US', variables: ['Aisha', 'Tuesday'] }
  const templated = await submit(operator, template, 'registered-template')
  assert.equal(templated.status, 201)
  assert.equal((await approve(reviewer, templated.data)).status, 200)
  assert.equal((await owner(scoped('templates'), { method: 'DELETE', body: { name: template.template, locale: template.locale } })).status, 200)
  assert.equal((await owner('/v1/jobs/' + templated.data.id)).data.status, 'cancelled')
})

test('pause, schedule, work versioning, approval-bound handoff and session revocation', async t => {
  const { call, login, engine, store } = await fixture(t)
  const operator = await login('operator')
  const reviewer = await login('reviewer')
  const owner = await login('owner')
  const due = new Date(Date.now() + 45000).toISOString()
  const scheduled = (await submit(operator, action, 'scheduled', account, { due, timezone: 'Asia/Karachi' })).data
  assert.equal(scheduled.timezone, 'Asia/Karachi')
  assert.equal((await approve(reviewer, scheduled)).status, 200)
  await engine.tick()
  assert.equal((await owner('/v1/jobs/' + scheduled.id)).data.status, 'queued')
  assert.equal((await operator('/v1/jobs/' + scheduled.id + '/cancel', write({}))).status, 200)

  const manual = (await submit(operator, { kind: 'manual', operation: 'group_change', target: 'Project group', text: 'Update description' }, 'handoff')).data
  assert.equal((await approve(reviewer, manual)).status, 200)
  assert.equal((await owner('/v1/settings', { method: 'PATCH', body: { stopped: true } })).status, 200)
  await engine.tick()
  assert.equal((await operator('/v1/jobs/' + manual.id)).data.status, 'queued')
  assert.equal((await owner('/v1/settings', { method: 'PATCH', body: { stopped: false } })).status, 200)
  await engine.tick()
  assert.equal((await operator('/v1/jobs/' + manual.id)).data.status, 'manual_ready')
  assert.equal((await operator('/v1/jobs/' + manual.id + '/complete', write({ evidence: 'Admin confirmed the description.' }))).data.status, 'succeeded')

  const draft = (await operator(scoped('workflows'), write({ name: 'Support', keyword: 'help', response: 'How can we help?' }))).data
  assert.equal(draft.status, 'draft')
  assert.equal((await operator(scoped('workflows/test'), write({ keyword: 'Help', sample: 'help please' }))).data.matched, true)
  assert.equal((await owner(scoped('workflows/' + draft.id), { method: 'PATCH', body: { version: 1, status: 'published' } })).status, 200)
  const msg = incoming('workflow-event', 'Help with my appointment')
  await postEvent(call, { messages: [msg] })
  await postEvent(call, { messages: [msg] })
  assert.equal(store.get("SELECT COUNT(*) AS n FROM jobs WHERE actor LIKE 'workflow:%' AND status='awaiting_approval'").n, 1)
  assert.equal((await owner('/v1/sessions/operator', { method: 'DELETE' })).status, 200)
  assert.equal((await operator('/v1/session')).status, 401)
})

test('enforces media ownership, MIME signature, manual capability and account role restrictions', async t => {
  const { login } = await fixture(t)
  const owner = await login('owner')
  const reviewer = await login('reviewer')
  const alternate = (await owner('/v1/accounts', write({ name: 'Another test account', mode: 'simulator' }))).data
  assert.equal((await reviewer('/v1/accounts', write({ name: 'Forbidden', mode: 'simulator' }))).status, 403)
  assert.equal((await reviewer('/v1/accounts')).data.find(row => row.id === account).phone_id, undefined)
  assert.equal((await reviewer(scoped('contacts'))).status, 403)
  assert.equal((await reviewer(scoped('media'))).status, 403)
  assert.equal((await reviewer(scoped('conversations'))).status, 200)
  assert.equal((await owner(scoped('media', account) + '&name=bad.pdf', { method: 'POST',
    raw: Buffer.from('bad'), headers: { 'Content-Type': 'application/pdf' } })).status, 400)
  const media = await owner(scoped('media') + '&name=invoice.pdf', { method: 'POST',
    raw: Buffer.from('%PDF- synthetic fixture'), headers: { 'Content-Type': 'application/pdf' } })
  assert.equal(media.status, 201)
  assert.equal((await owner(scoped('media', alternate.id))).data.length, 0)
  assert.equal((await owner(scoped('media/' + media.data.id, alternate.id), { method: 'DELETE' })).status, 404)
  const mediaJob = await submit(owner, { kind: 'document', phone, media: media.data.id }, 'document')
  assert.equal(mediaJob.status, 201)
  const manual = (await owner('/v1/accounts', write({ name: 'Personal handoffs', mode: 'manual' }))).data
  assert.equal((await submit(owner, action, 'manual-blocked', manual.id)).status, 409)
  assert.equal((await owner('/v1/accounts/' + manual.id + '/capabilities')).data.capabilities.length > 0, true)
})

const seeds = ['JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', 'MZXW6YTBOI======MZXW6YTBOI======'.replaceAll('=', 'A')]
function currentCode(seed) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bits = [...seed].map(char => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('')
  const bytes = Buffer.from((bits.match(/.{8}/g) ?? []).map(part => parseInt(part, 2)))
  const step = Math.floor(Date.now() / 30000)
  const buffer = Buffer.alloc(8)
  buffer.writeBigUInt64BE(BigInt(step))
  const hash = createHmac('sha1', bytes).update(buffer).digest()
  return String((hash.readUInt32BE(hash.at(-1) & 15) & 0x7fffffff) % 1000000).padStart(6, '0')
}

test('live-mode MFA and tenant boundaries, Graph payload, uncertain-send reconciliation and no resend', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-auth-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const users = join(dir, 'users.json')
  const password = 'a-synthetic-long-password'
  const hash = hashPassword(password)
  const members = [
    { id: 'owner', workspace: 'alpha', hash, role: 'owner', totp: seeds[0] },
    { id: 'reviewer', workspace: 'alpha', hash, role: 'reviewer', totp: seeds[1] },
    { id: 'owner', workspace: 'beta', hash, role: 'owner', totp: seeds[0] }
  ]
  writeFileSync(users, json(members), { mode: 0o600 })
  const key = 'synthetic-live-webhook-secret'
  const phoneId = '11223344'
  const bindings = join(dir, 'bindings.json')
  writeFileSync(bindings, json([{ workspace: 'alpha', phoneId, businessId }]), { mode: 0o600 })
  const calls = []
  let result
  const mock = async (url, options) => {
    calls.push({ url, options })
    if (result) return result()
    throw new Error('Synthetic connection loss after dispatch')
  }
  const { call, login, engine, store } = await fixture(t, { fetcher: mock, env: {
    APP_MODE: 'live', APP_ORIGIN: 'https://automation.example', INTEGRITY_KEY: '1a'.repeat(32),
    USERS_FILE: users, META_ACCOUNT_BINDINGS_FILE: bindings,
    META_APP_SECRET: key, WEBHOOK_VERIFY_TOKEN: 'synthetic-liveness-verify',
    META_GRAPH_VERSION: 'v99.0', ['META_TOKEN_' + phoneId]: 'synthetic-provider-token'
  } })
  const code = currentCode(seeds[0])
  assert.ok(totpStep(seeds[0], code))
  assert.equal((await call('/v1/login', write({ username: 'owner', workspace: 'beta', password, code: 'bad' }))).status, 401)
  const owner = await login('owner', 'alpha', password, code)
  const other = await login('owner', 'beta', password, code)
  const reviewer = await login('reviewer', 'alpha', password, currentCode(seeds[1]))
  assert.equal((await call('/v1/login', write({ username: 'owner', workspace: 'alpha', password, code }))).status, 401)
  assert.equal((await owner('/v1/settings', { method: 'PATCH', body: { stopped: true },
    headers: { Origin: 'https://sibling.example' } })).status, 403)
  const providerAccount = { name: 'Live test', mode: 'meta', phoneId, businessId }
  assert.equal((await other('/v1/accounts', write(providerAccount))).status, 403)
  assert.equal((await owner('/v1/accounts', write({ ...providerAccount, businessId: '9999' }))).status, 403)
  const row = (await owner('/v1/accounts', write(providerAccount))).data
  assert.equal((await other('/v1/accounts')).data.length, 0)
  assert.equal((await other(scoped('contacts', row.id))).status, 404)
  await postEvent(call, { messages: [incoming('live-inbound', 'Please help')] }, key, phoneId)
  await owner(scoped('contacts', row.id), write({ phone, name: 'Test user', consent: 'opted_in', source: 'Test form' }))
  const job = (await submit(owner, action, 'meta-job', row.id)).data
  assert.equal((await other('/v1/jobs/' + job.id)).status, 404)
  await approve(reviewer, job)
  await engine.tick()
  await engine.tick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://graph.facebook.com/v99.0/11223344/messages')
  assert.equal(JSON.parse(calls[0].options.body).biz_opaque_callback_data, job.id)
  assert.equal((await owner('/v1/jobs/' + job.id)).data.status, 'uncertain')
  const receipt = { id: 'wamid.synthetic', status: 'delivered', recipient_id: phone, biz_opaque_callback_data: job.id,
    timestamp: Math.floor(Date.now() / 1000) }
  await postEvent(call, { statuses: [{ ...receipt, recipient_id: '15550109999' }] }, key, phoneId)
  assert.equal((await owner('/v1/jobs/' + job.id)).data.status, 'uncertain')
  await postEvent(call, { statuses: [receipt, { ...receipt, status: 'sent' }, receipt] }, key, phoneId)
  assert.equal((await owner('/v1/jobs/' + job.id)).data.status, 'succeeded')
  assert.equal(store.get("SELECT COUNT(*) AS n FROM messages WHERE id='wamid.synthetic'").n, 1)
  assert.equal(calls.length, 1)

  const next = (await submit(owner, action, 'meta-rate-limit', row.id)).data
  await approve(reviewer, next)
  result = () => new Response(null, { status: 429, headers: { 'Retry-After': '45' } })
  await engine.tick()
  const rateLimited = (await owner('/v1/jobs/' + next.id)).data
  assert.equal(rateLimited.status, 'rate_limited')
  assert.ok(rateLimited.attempts[0].retry_at - rateLimited.attempts[0].ended >= 44900)
  engine.releaseRateLimits()
  await engine.tick()
  assert.equal(calls.length, 2)
  const approvedDue = rateLimited.due
  store.run('UPDATE attempts SET retry_at=? WHERE job=?', Date.now() - 1, next.id)
  result = () => Response.json({ messages: [{ id: 'wamid.after_backoff' }] })
  engine.releaseRateLimits()
  await engine.tick()
  const retried = (await owner('/v1/jobs/' + next.id)).data
  assert.equal(retried.status, 'verifying')
  assert.equal(retried.due, approvedDue)
  assert.equal(retried.attempts.length, 2)
  assert.equal(calls.length, 3)
  const personal = (await owner('/v1/accounts', write({ name: 'Personal account', mode: 'manual' }))).data
  const personalAction = { kind: 'manual', operation: 'personal_message', target: 'Authorized test contact', phone,
    text: 'Sensitive draft stays in the workspace' }
  assert.equal((await submit(owner, personalAction, 'cross-channel', row.id)).status, 409)
  assert.equal((await submit(owner, personalAction, 'before-consent', personal.id)).status, 409)
  await owner(scoped('contacts', personal.id), write({ phone, consent: 'opted_in', source: 'Personal contact permission' }))
  const manual = (await submit(owner, personalAction, 'live-handoff', personal.id)).data
  const url = '/v1/jobs/' + manual.id + '/open'
  assert.equal((await owner(url)).status, 409)
  await approve(reviewer, manual)
  await engine.tick()
  assert.equal((await reviewer(url)).status, 403)
  assert.equal((await other(url)).status, 404)
  const open = await owner(url)
  assert.equal(open.status, 303)
  assert.equal(open.response.headers.get('location'), 'https://wa.me/' + phone)
  assert.equal(open.response.headers.get('referrer-policy'), 'no-referrer')
  assert.match(store.verifyAudit().alpha, /^h1:/)
  await owner('/v1/settings', { method: 'PATCH', body: { stopped: true } })
  assert.equal((await owner(url)).status, 409)
  store.run('UPDATE session_authorizations SET last_seen=?', Date.now() - 31 * 60000)
  assert.equal((await owner('/v1/session')).status, 401)
})

test('blocks a modified approval before creating a dispatch attempt', async t => {
  const { login, engine, store } = await fixture(t)
  const operator = await login('operator')
  const reviewer = await login('reviewer')
  const first = (await submit(operator)).data
  await approve(reviewer, first)
  store.run('UPDATE jobs SET payload=? WHERE id=?', json({ action: { ...action, text: 'Modified after review' } }), first.id)
  await engine.tick()
  const detail = (await operator('/v1/jobs/' + first.id)).data
  assert.equal(detail.status, 'failed')
  assert.match(detail.outcome, /payload changed/)
  assert.equal(detail.attempts.length, 0)
})

test('checks Meta approval, locale and exact template body before dispatch', async () => {
  const { createProvider, providerPayload } = await import('../src/provider.js')
  const template = { kind: 'template', phone, template: 'appointment_reminder', locale: 'en_US',
    variables: ['Aisha'], preview: 'Hello {{1}}' }
  const account = { mode: 'meta', phone_id: '11223344', business_id: businessId }
  const templateRow = { name: template.template, language: template.locale, status: 'APPROVED',
    parameter_format: 'POSITIONAL', components: [{ type: 'BODY', text: template.preview }] }
  const provider = createProvider({ META_GRAPH_VERSION: 'v99.0', META_TOKEN_11223344: 'mock-token' }, async url => {
    const path = new URL(url)
    assert.equal(path.pathname, '/v99.0/' + businessId + '/message_templates')
    assert.equal(path.searchParams.get('name'), template.template)
    return Response.json({ data: [templateRow] })
  }, () => true)
  assert.equal((await provider.verifyTemplate(account, template)).status, 'ok')
  assert.equal((await provider.verifyTemplate(account, { ...template, preview: 'Changed' })).status, 'failed')
  templateRow.status = 'REJECTED'
  assert.equal((await provider.verifyTemplate(account, template)).status, 'failed')
  assert.equal(providerPayload({ id: 'test' }, template).template.components[0].parameters[0].text, 'Aisha')
})

test('interactive messages, location and reactions are typed, opted in and separately approved', async t => {
  const { login, engine } = await fixture(t)
  const operator = await login('operator')
  const reviewer = await login('reviewer')
  const { providerPayload } = await import('../src/provider.js')
  const messages = [
    { kind: 'buttons', phone, text: 'Choose an option.', options: ['Support', 'Billing'] },
    { kind: 'list', phone, text: 'Choose a service.', button: 'View services', options: ['Repairs', 'Delivery'] },
    { kind: 'location', phone, latitude: 0, longitude: 90, name: 'Pickup point' },
    { kind: 'reaction', phone, reply: 'sample-0', emoji: '👍' }
  ]
  for (const input of messages) {
    const response = await submit(operator, input, input.kind)
    assert.equal(response.status, 201, JSON.stringify(response.data))
    await approve(reviewer, response.data)
    await engine.tick()
    assert.equal((await operator('/v1/jobs/' + response.data.id)).data.status, 'succeeded')
  }
  assert.equal((await submit(operator, { ...messages[0], options: ['Support', ' support '] }, 'dup')).status, 400)
  assert.equal((await submit(operator, { ...messages[2], longitude: 181 }, 'invalid-location')).status, 400)
  assert.equal((await submit(operator, { ...messages[3], reply: 'sample-1' }, 'foreign-quote')).status, 409)
  const wire = messages.map(input => providerPayload({ id: 'job' }, input))
  assert.deepEqual(wire[0].interactive.action.buttons[0], { type: 'reply', reply: { id: 'choice-1', title: 'Support' } })
  assert.equal(wire[1].interactive.action.sections[0].rows[1].title, 'Delivery')
  assert.deepEqual(wire[2].location, { latitude: 0, longitude: 90, name: 'Pickup point' })
  assert.deepEqual(wire[3].reaction, { message_id: 'sample-0', emoji: '👍' })
  assert.equal(wire[3].context, undefined)
})

test('consent records preserve evidence and stale opt-outs do not override explicit newer consent', async t => {
  const { call, login, store } = await fixture(t)
  const operator = await login('operator')
  const optedIn = write({ phone, consent: 'opted_in', source: 'Authorized test form' })
  assert.equal((await operator(scoped('contacts'), optedIn)).status, 200)
  await postEvent(call, { messages: [incoming('older-optout', 'STOP', Math.floor(Date.now() / 1000) - 15)] })
  assert.equal((await operator(scoped('contacts/' + phone + '/consent'))).data[0].consent, 'opted_in')
  await postEvent(call, { messages: [incoming('fresh-optout', 'STOP')] })
  const history = (await operator(scoped('contacts/' + phone + '/consent'))).data
  assert.equal(history[0].consent, 'opted_out')
  assert.equal(history[1].source, 'Authorized test form')
  assert.throws(() => store.run('DELETE FROM consent_events'), /append only/)
})
