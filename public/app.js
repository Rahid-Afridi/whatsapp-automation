const root = document.querySelector('#app')
const toast = document.querySelector('#toast')
const icons = {
  home: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  inbox: '<path d="M4 5h16v12H9l-5 4V5Z"/><path d="M8 9h8m-8 4h5"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2M16 5a3 3 0 0 1 0 6m2 3a4 4 0 0 1 3 4v2"/>',
  media: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1"/><path d="m3 17 5-4 3 2 4-5 6 6"/>',
  stack: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5"/>',
  send: '<path d="m21 3-7 18-4-7-7-4 18-7Zm0 0L10 14"/>',
  call: '<path d="M6 3h4l2 5-3 2a14 14 0 0 0 5 5l2-3 5 2v4c0 2-2 3-4 3A17 17 0 0 1 3 7c0-2 1-4 3-4Z"/>',
  box: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V4h8v3m-13 5h18m-9 0v3"/>',
  spark: '<path d="M12 3 14.5 9.5 21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/>',
  workflow: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M6 9v9h9m3-3V6H9"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  shield: '<path d="m12 3 8 3v6c0 5-5 8-8 9-3-1-8-4-8-9V6l8-3Zm-3 9 2 2 4-4"/>',
  engine: '<path d="M9 3v5m6-5v5M7 8h10v5a5 5 0 0 1-10 0V8Zm5 10v3"/>',
  report: '<path d="M4 20h16M7 16v-4m5 4V7m5 9V4"/>',
  audit: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6m-6 4h6m-6 4h4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/><circle cx="12" cy="12" r="7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5m11 0a8 8 0 0 0-13-6l-2 2m-1 4a8 8 0 0 0 13 6l2-2"/>',
  warning: '<path d="M12 3 2 20h20L12 3Zm0 6v4m0 3h.01"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>'
}
const svg = key => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[key] ?? ''}</svg>`
const groups = [
  ['Workspace', [['/', 'Overview', 'home'], ['/inbox', 'Inbox', 'inbox'], ['/contacts', 'Contacts', 'users'], ['/media', 'Media library', 'media'], ['/accounts', 'Accounts', 'stack'], ['/handoffs', 'WhatsApp handoffs', 'send']]],
  ['Automation', [['/assistant', 'Command center', 'spark'], ['/workflows', 'Workflows', 'workflow'], ['/jobs', 'Jobs & schedules', 'clock'],
    ['/approvals', 'Approvals', 'shield'], ['/business', 'Business tools', 'box'], ['/groups', 'Groups', 'users'], ['/publishing', 'Publishing', 'send'], ['/calls', 'Calls & voice', 'call']]],
  ['Administration', [['/engines', 'Engines', 'engine'], ['/reports', 'Reports', 'report'], ['/audit', 'Audit log', 'audit'], ['/settings', 'Settings', 'settings']]]
]
const routes = new Map(groups.flatMap(([, pages]) => pages.map(([path, label, icon]) => [path, { label, icon }])))
routes.set('/workspace', { label: 'Workspace', icon: 'users' })
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const enc = encodeURIComponent
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone
const date = (value, zone = localZone) => value == null ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(value)
const titleCase = value => String(value ?? '').replaceAll('_', ' ').replace(/^./, c => c.toUpperCase())
const chip = value => `<span class="chip ${['succeeded', 'opted_in', 'published', 'delivered', 'read', 'active'].includes(value)
  ? 'good' : ['failed', 'rejected', 'opted_out', 'uncertain'].includes(value) ? 'bad'
    : ['queued', 'awaiting_approval', 'manual_ready', 'rate_limited'].includes(value) ? 'warn' : ''}">${escape(titleCase(value))}</span>`
const empty = (title, detail, icon = 'inbox') => `<div class="empty"><span class="empty-icon">${svg(icon)}</span><strong>${escape(title)}</strong><p>${escape(detail)}</p></div>`
const heading = (text, description, actions = '') => `<div class="heading"><div><h1>${escape(text)}</h1><p>${escape(description)}</p></div><div class="actions">${actions}</div></div>`
const card = (text, body, actions = '') => `<section class="card"><header class="card-head"><h2>${escape(text)}</h2>${actions}</header>${body}</section>`
const button = (label, { icon, primary = false, type = 'button', ...attrs } = {}) =>
  `<button type="${type}" class="btn ${primary ? 'primary' : ''}" ${Object.entries(attrs).map(([k, v]) => `${k}="${escape(v)}"`).join(' ')}>${icon ? svg(icon) : ''}${escape(label)}</button>`
const link = (path, text, main = false, icon = '') => `<a class="btn ${main ? 'primary' : ''}" href="${escape(path)}" data-route>${icon ? svg(icon) : ''}${escape(text)}</a>`
const formField = (text, name, attrs = '', value = '') => `<label>${escape(text)}<input name="${name}" ${attrs} value="${escape(value)}"></label>`
const area = (text, name, attrs = '', value = '') => `<label>${escape(text)}<textarea name="${name}" ${attrs}>${escape(value)}</textarea></label>`
const options = (items, value = '') => items.map(([id, name]) => `<option value="${escape(id)}" ${id === value ? 'selected' : ''}>${escape(name)}</option>`).join('')
const select = (text, name, items, value = '') => `<label>${escape(text)}<select name="${name}">${options(items, value)}</select></label>`
const submit = (name, icon) => button(name, { primary: true, type: 'submit', icon })
let session
let accounts = []
let accountId = ''
let available = false
let toastTimer
let viewVersion = 0
let activeDialog
let submitting = false
let folderOpen = false
const currentAccount = () => accounts.find(account => account.id === accountId)
const roleIn = (...roles) => roles.includes(session?.user.role)
const canWrite = () => roleIn('owner', 'admin', 'operator')
const canMessage = () => canWrite() && currentAccount()?.mode !== 'manual'
const canAdmin = () => roleIn('owner', 'admin')
const canReview = () => roleIn('owner', 'admin', 'reviewer')
const canAudit = () => roleIn('owner', 'admin', 'auditor')
const qs = () => new URLSearchParams(location.search)
const resource = (name, params = {}) => `/v1/${name}?${new URLSearchParams({ account: accountId, ...params })}`

async function request(url, method = 'GET', body, headers = {}) {
  const isFile = body instanceof File
  const result = await fetch(url, { method, headers: {
    ...(body === undefined ? {} : { 'Content-Type': isFile ? body.type : 'application/json' }), ...headers
  }, ...(body === undefined ? {} : { body: isFile ? body : JSON.stringify(body) }) })
  const data = await result.json()
  if (!result.ok) throw Object.assign(new Error(data.error ?? 'Request failed.'), { trace: data.trace, status: result.status })
  return data
}

function notify(text, error = false) {
  clearTimeout(toastTimer)
  toast.textContent = text
  toast.classList.toggle('error', error)
  toast.classList.add('show')
  toastTimer = setTimeout(() => toast.classList.remove('show'), 5200)
}

function errorText(error) {
  return error.trace ? `${error.message} (Reference ${error.trace})` : error.message || 'Connection unavailable.'
}

function navigate(path, replace = false) {
  history[replace ? 'replaceState' : 'pushState']({}, '', path)
  folderOpen = false
  render(true)
}

const brand = `<div class="brand"><span>${svg('inbox')}</span><div><b>Automation OS</b><small>WhatsApp workspace</small></div></div>`
function loginView(demo) {
  root.innerHTML = `<main id="content" class="login"><section class="login-card">${brand}
    <h1>Sign in to your workspace</h1>
    <p>${demo ? 'Use the simulator with an operator, reviewer or owner account.' : 'Enter your workspace credentials and authenticator code.'}</p>
    <form data-form="login" class="form-grid">
    ${formField('Workspace', 'workspace', 'required autocomplete="organization"', demo ? 'demo' : '')}
    ${demo ? select('Demo role', 'username', [['operator','Operator'],['reviewer','Reviewer'],['owner','Owner']]) :
      formField('Username', 'username', 'required autocomplete="username"')}
    ${formField('Password', 'password', 'type="password" required autocomplete="current-password"', demo ? 'local-demo-password' : '')}
    ${demo ? '' : formField('Authenticator code', 'code', 'inputmode="numeric" maxlength="6" pattern="[0-9]{6}" required autocomplete="one-time-code"')}
    <p class="form-error" role="alert" hidden></p>${submit('Sign in', 'arrow')}</form></section></main>`
  root.setAttribute('aria-busy', 'false')
}

function allowedPath(path) {
  if (['/reports', '/audit'].includes(path)) return canAudit()
  if (path === '/approvals') return canReview()
  if (['/accounts', '/settings', '/engines'].includes(path)) return canAdmin()
  if (path === '/inbox') return !roleIn('auditor')
  if (['/contacts', '/media', '/business', '/assistant', '/workflows', '/groups', '/publishing', '/calls', '/handoffs'].includes(path)) return canWrite()
  return true
}

function shell(content, busy = false) {
  const path = location.pathname
  const account = currentAccount()
  const active = routes.get(path)
  root.innerHTML = `<div class="layout">
    <aside class="sidebar ${folderOpen ? 'open' : ''}" id="navigation">${brand}
      <nav aria-label="Workspace navigation">${groups.map(([label, pages]) => {
        const visible = pages.filter(([url]) => allowedPath(url))
        return visible.length ? `<div class="nav-section"><p>${label}</p>${visible.map(([url, title, icon]) =>
          `<a href="${url}" data-route ${path === url ? 'aria-current="page"' : ''}>${svg(icon)}${title}</a>`).join('')}</div>` : ''
      }).join('')}</nav>
      <div class="profile"><span class="avatar">${escape(session.user.id.slice(0, 2).toUpperCase())}</span>
        <div><b>${escape(session.user.id)}</b><small>${escape(titleCase(session.user.role))}</small></div>
        <button type="button" data-click="logout" title="Sign out" aria-label="Sign out">${svg('arrow')}</button></div>
    </aside>
    <div class="workspace">
      <header class="topbar">
        <div class="crumb"><button class="icon-button mobile-toggle" aria-label="Toggle navigation" aria-controls="navigation" aria-expanded="${folderOpen}" data-click="menu">${svg('menu')}</button>
        <a href="/workspace" data-route>${escape(titleCase(session.user.workspace))} workspace</a><span aria-hidden="true">/</span><b>${escape(active?.label ?? '')}</b></div>
        <div class="scope">${session.stopped ? chip('dispatch_paused') : session.demo ? chip('simulator') : chip('live')}
          <select aria-label="Account scope" id="account-scope" ${accounts.length ? '' : 'disabled'}>${options(accounts.map(item => [item.id, item.name]), account?.id) || '<option>No accounts</option>'}</select></div>
      </header>
      <main id="content" tabindex="-1" aria-busy="${busy}">${content}</main>
    </div></div>`
  root.setAttribute('aria-busy', 'false')
}

function table(columns, rows) {
  return `<div class="table-wrap"><table><thead><tr>${columns.map(name => `<th scope="col">${escape(name)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map((cell, index) => `<td data-label="${escape(columns[index])}">${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}
function actionLabel(job) {
  const action = job.action
  if (!action) return job.id.slice(0, 8)
  return action.kind === 'manual' ? action.target : '+' + action.phone
}
function jobTable(jobs) {
  return jobs.length ? table(['Target', 'Status', 'Scheduled', ''], jobs.map(job => [
    `<strong>${escape(actionLabel(job))}</strong><small>${escape(titleCase(job.action?.kind ?? 'job'))}</small>`,
    chip(job.status), escape(date(job.due, job.timezone)), link(`/jobs?id=${enc(job.id)}`, 'Details')
  ])) : empty('No jobs yet', 'Submitted actions and their delivery results will appear here.', 'clock')
}

async function overview() {
  const data = await request(resource('overview'))
  const account = currentAccount()
  const actions = `${button('Refresh', { icon: 'refresh', 'data-click': 'refresh' })}${canMessage() ? button('New message', { icon: 'plus', primary: true, 'data-click': 'compose' }) : (canWrite() ? link('/handoffs', 'New handoff', true) : '')}`
  const metrics = [
    ['Pending approvals', data.approvals, 'shield', 'purple', canReview() ? '/approvals' : '/jobs'],
    ['Queued jobs', data.queued, 'clock', 'blue', '/jobs?status=queued'],
    ['Delivered messages', data.delivered, 'check', 'green', '/jobs?status=succeeded'],
    ['Failed or uncertain', data.failed, 'warning', 'amber', '/jobs']
  ]
  return `${heading('Overview', 'Monitor message delivery, scheduled jobs and approvals.', actions)}
    <div class="account-banner"><div class="banner-icon">${svg('engine')}</div><div class="banner-copy"><strong>${escape(account.name)}</strong>
    <span>${escape(account.mode === 'simulator' ? 'Simulator · uses synthetic data' : account.mode === 'meta' ? 'WhatsApp Business Cloud API' : 'Manual handoff account')}</span></div>
    ${chip(data.stopped || account.paused ? 'paused' : 'active')}${canAdmin() ? link('/accounts', 'Manage account', false, 'arrow') : ''}</div>
    <section class="metrics" aria-label="Job totals">${metrics.map(([label, count, icon, color, path]) =>
      `<a class="metric" href="${path}" data-route><span class="metric-top"><span class="metric-icon ${color}">${svg(icon)}</span>${svg('arrow')}</span>
      <strong>${count}</strong><span>${label}</span></a>`).join('')}</section>
    <div class="overview-grid">${card('Recent jobs', jobTable(data.recent), link('/jobs', 'View all jobs', false, 'arrow'))}
    ${card('Quick actions', `<div class="quick-actions">
      ${canMessage() ? `<button data-click="compose"><span class="quick-icon">${svg('send')}</span><span><b>Compose message</b><small>Draft text, media or a template</small></span>${svg('arrow')}</button>` : ''}
      ${allowedPath('/inbox') ? `<a href="/inbox" data-route><span class="quick-icon">${svg('inbox')}</span><span><b>Open inbox</b><small>Read account conversations</small></span>${svg('arrow')}</a>` : ''}
      <a href="/jobs" data-route><span class="quick-icon">${svg('clock')}</span><span><b>Inspect jobs</b><small>Review job updates and delivery</small></span>${svg('arrow')}</a>
      ${canAdmin() ? `<a href="/settings" data-route><span class="quick-icon">${svg('shield')}</span><span><b>Dispatch controls</b><small>Pause or resume workspace dispatch</small></span>${svg('arrow')}</a>` : ''}
    </div>`)}</div>`
}

async function accountPage() {
  return heading('Accounts', 'Manage provider connections and account availability.', canAdmin() ?
    button('Add account', { icon: 'plus', primary: true, 'data-click': 'add-account' }) : '') +
    card('Workspace accounts', accounts.length ? table(['Account', 'Provider', 'Status', 'Controls'], accounts.map(account => [
      `<strong>${escape(account.name)}</strong><small>${escape(account.phone_id ?? account.id)}</small>`,
      escape(account.mode === 'meta' ? 'Meta Cloud API' : titleCase(account.mode)), chip(account.paused ? 'paused' : 'active'),
      canAdmin() ? `<div class="actions">${account.mode === 'manual' ? '' : button('Test connection', { 'data-click': 'probe', 'data-id': account.id })}
        ${button(account.paused ? 'Resume' : 'Pause', { 'data-click': 'account-state', 'data-id': account.id })}</div>` : '—'
    ])) : empty('No connected accounts', 'An administrator can add an account.', 'engine'))
}

function filters(placeholder, filter = '') {
  return `<form class="filters" role="search" data-form="filter">
    ${formField(placeholder, 'q', 'type="search" maxlength="100"', qs().get('q'))}${filter}
    ${button('Apply', { type: 'submit' })}</form>`
}
function pagination(count) {
  const query = qs()
  const offset = Number(query.get('offset') ?? 0)
  const entry = value => {
    query.set('offset', Math.max(0, value))
    return location.pathname + '?' + query.toString()
  }
  if (!offset && count < 100) return ''
  return `<div class="pager">${offset ? link(entry(offset - 100), 'Previous') : ''}${count >= 100 ? link(entry(offset + 100), 'Next') : ''}</div>`
}
async function inbox() {
  const params = { q: qs().get('q') ?? '', filter: qs().get('filter') ?? '', offset: qs().get('offset') ?? 0 }
  const list = await request(resource('conversations', params))
  const phone = qs().get('phone') ?? list[0]?.phone
  const before = qs().get('before')
  const thread = phone ? await request(resource('conversations/' + enc(phone), before ? { before, beforeId: qs().get('beforeId') ?? '' } : {})) : null
  const { contact, messages } = thread ?? {}
  const path = number => '/inbox?' + new URLSearchParams({ ...params, phone: number })
  const listContent = list.length ? `<div class="threads">${list.map(row =>
    `<a href="${escape(path(row.phone))}" data-route aria-current="${row.phone === phone}" class="thread-row"><span class="avatar">${escape((row.name || row.phone).slice(0, 2).toUpperCase())}</span>
    <span><strong>${escape(row.name || '+' + row.phone)}</strong><small>${escape('+' + row.phone)}</small></span>${row.unread ? `<span class="unread">${row.unread}</span>` : ''}</a>`).join('')}</div>${pagination(list.length)}` :
    empty('No conversations', 'Incoming events from this account appear here.')
  const top = messages?.[0]
  const older = top && messages.length >= 100 ? link(path(phone) + '&before=' + enc(top.created) + '&beforeId=' + enc(top.id), 'Older messages') : ''
  const threadContent = contact ? `<section class="card thread-panel"><header class="card-head"><div><h2>${escape(contact.name || '+' + phone)}</h2>
    <small>+${escape(phone)} · ${escape(titleCase(contact.state))}${contact.assignee ? ' · ' + escape(contact.assignee) : ''}</small></div>${canWrite() ?
      button('Conversation settings', { 'data-click': 'thread-settings', 'data-id': phone }) : ''}</header>
    <div class="transcript">${older}${messages.length ? messages.map(message => `<div class="message ${message.direction}">
      <p>${escape(message.body || titleCase(message.kind))}</p><small>${escape(date(message.created))} · ${escape(titleCase(message.state))}</small>
      ${canMessage() ? button('Quote', { 'data-click': 'quote', 'data-phone': phone, 'data-id': message.id }) : ''}
      ${canMessage() && !['reaction','unsupported'].includes(message.kind)
        ? button('React', { 'data-click': 'react', 'data-phone': phone, 'data-id': message.id }) : ''}</div>`).join('') :
      empty('No messages on file', 'Message history appears as events arrive.')}</div>
    ${canWrite() ? `<footer>${chip(contact.consent)}${canMessage() ? button('Draft reply', { primary: true, icon: 'send', 'data-click': 'compose', 'data-phone': phone }) :
        button('Draft personal message', { primary: true, icon: 'send', 'data-click': 'manual', 'data-phone': phone, 'data-operation': 'personal_message' })}</footer>` : ''}</section>` :
    card('Conversation', empty('Select a conversation', 'Choose a conversation to read its retained messages.'))
  return heading('Inbox', 'Review conversations, assign work and draft replies.', session.demo && canWrite() ?
    button('Simulate incoming', { icon: 'plus', 'data-click': 'simulate', 'data-phone': phone ?? '' }) : '') +
    `<div class="inbox-grid">${card('Conversations', filters('Search conversations', select('Filter', 'filter', [['','All'],['unread','Unread']], params.filter)) + listContent)}${threadContent}</div>`
}

async function contacts() {
  const rows = await request(resource('contacts', { q: qs().get('q') ?? '', offset: qs().get('offset') ?? '0' }))
  return heading('Contacts', 'Manage recipient details and record messaging consent.', canWrite() ?
    button('Add contact', { primary: true, icon: 'plus', 'data-click': 'contact' }) + button('Import contacts', { 'data-click': 'import' }) : '') +
    card('Account contacts', filters('Search contacts') + (rows.length ? table(['Name', 'Phone', 'Consent', 'Label', ''], rows.map(row => [
      `<strong>${escape(row.name || 'Unnamed contact')}</strong><small>${escape(row.source)}</small>`, '+' + escape(row.phone),
      chip(row.consent), escape(row.label || '—'), `<div class="actions">
        ${button('Consent history', { 'data-click': 'consent-history', 'data-id': row.phone })}
        ${canWrite() ? button('Edit', { 'data-click': 'contact', 'data-id': row.phone, 'data-name': row.name,
          'data-label': row.label, 'data-consent': row.consent, 'data-source': row.source }) : ''}</div>`
    ])) + pagination(rows.length) : empty('No contacts', 'Add a contact to record consent before messaging.', 'users')))
}

async function jobs(approval = false) {
  const id = qs().get('id')
  if (id) {
    const job = await request('/v1/jobs/' + enc(id))
    if (job.account !== accountId) throw new Error('Select the account that owns this job.')
    const act = job.action
    const values = [
      ['Target', actionLabel(job)], ['Operation', titleCase(act?.operation ?? act?.kind ?? 'job')],
      ['Requested by', job.actor], ['Scheduled', date(job.due, job.timezone)], ['Time zone', job.timezone],
      ['Expires', date(job.expires, job.timezone)], ['Reviewer', job.reviewer],
      ['Approval expires', job.approval_expires ? date(job.approval_expires, job.timezone) : null],
      ['Latest update', job.outcome], ['Quoted message', act?.reply], ['Template', act?.template],
      ['Locale', act?.locale], ['Media file', job.asset?.filename], ['Media ID', act?.media], ['Variables', act?.variables?.join(' · ')],
      ['Handoff phone', act?.kind === 'manual' && act.phone ? '+' + act.phone : null], ['Menu button', act?.button],
      ['Reaction', act?.kind === 'reaction' ? act.emoji || 'Remove reaction' : null],
      ['Location', act?.kind === 'location' ? [act.name, act.latitude + ', ' + act.longitude].filter(Boolean).join(' · ') : null]
    ].filter(([, value]) => value)
    const decision = canReview() && job.status === 'awaiting_approval' && job.actor !== session.user.id
    const cancel = canWrite() && (canAdmin() || job.actor === session.user.id) && ['awaiting_approval','queued','rate_limited','manual_ready'].includes(job.status)
    const complete = canWrite() && job.status === 'manual_ready' && (canAdmin() || job.actor === session.user.id)
    return heading('Job details', job.id, button('Refresh', { icon: 'refresh', 'data-click': 'refresh' }) +
      link(approval ? '/approvals' : '/jobs', 'Back to list')) +
      card('Action record', `<div class="record">${chip(job.status)}<dl>${values.map(([label, value]) =>
        `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
        ${job.quote ? `<div class="preview"><h3>Quoted message</h3><p>${escape(job.quote)}</p></div>` : ''}
        ${act?.guidance ? `<div class="notice">${escape(act.guidance)}</div>` : ''}
        ${act?.text || act?.preview ? `<div class="preview"><h3>${act.kind === 'manual' ? 'Handoff instructions' : 'Message preview'}</h3>
          <p>${escape(act.text ?? act.preview)}</p>${act.options ? `<ol>${act.options.map(option => `<li>${escape(option)}</li>`).join('')}</ol>` : ''}</div>` : ''}
        <div class="actions">${decision ? [
          ['Approve','approve'],['Request revision','revise'],['Reject','reject']
        ].map(([label, status]) => button(label, { primary: status === 'approve', 'data-click': 'decision', 'data-id': id, 'data-decision': status })).join('') : ''}
        ${cancel ? button('Cancel job', { 'data-click': 'cancel', 'data-id': id }) : ''}
        ${complete && !session.demo ? `<a class="btn" href="/v1/jobs/${enc(id)}/open" target="_blank" rel="noopener noreferrer">Open in WhatsApp</a>` : ''}
        ${complete ? button('Record completion', { primary: true, 'data-click': 'complete', 'data-id': id }) : ''}</div></div>`) +
      card('Dispatch attempts', job.attempts.length ? table(['Attempt','Started','Ended','Outcome'], job.attempts.map(attempt =>
        [attempt.number, escape(date(attempt.started)), escape(date(attempt.ended)), escape(attempt.outcome ?? 'In progress')])) : empty('No attempts yet', 'Scheduled attempts will appear here.', 'clock'))
  }
  const status = qs().get('status') ?? ''
  const rows = await request(resource(approval ? 'approvals' : 'jobs', { status, offset: qs().get('offset') ?? 0 }))
  if (!approval) return heading('Jobs & schedules', 'Track action progress, delivery and dispatch attempts.', canMessage() ?
    button('New scheduled message', { primary: true, icon: 'plus', 'data-click': 'compose' }) : '') +
    card('Account jobs', `<form class="filters" data-form="filter">${select('Status', 'status',
      [['','All'], ...['awaiting_approval','queued','verifying','succeeded','failed','uncertain','cancelled','rate_limited','manual_ready','rejected'].map(s => [s, titleCase(s)])], status)}
      ${button('Apply', { type: 'submit' })}</form>` + jobTable(rows) + pagination(rows.length))
  return heading('Approvals', 'Review the exact recipient, content, schedule and expiry before dispatch.') +
    card('Awaiting review', rows.length ? table(['Target','Requested by','Scheduled',''], rows.map(job => [
      escape(actionLabel(job)), escape(job.actor), escape(date(job.due, job.timezone)),
      link('/approvals?id=' + enc(job.id), 'Review', true)
    ])) + pagination(rows.length) : empty('No actions to review', 'Submitted messages and manual handoffs will appear here.', 'shield'))
}

async function mediaPage() {
  const rows = await request(resource('media'))
  return heading('Media library', 'Upload assets and select them when composing a message.', canWrite() ?
    button('Upload asset', { icon: 'plus', primary: true, 'data-click': 'media' }) : '') +
    card('Account assets', rows.length ? table(['File','Type','Uploaded',''], rows.map(row => [
      escape(row.filename), escape(titleCase(row.kind)), escape(date(row.created)),
      canAdmin() ? button('Remove reference', { 'data-click': 'remove-media', 'data-id': row.id }) : '—'
    ])) : empty('No uploaded media', 'Accepted formats include JPEG, PNG, PDF and MP4.', 'media'))
}

async function business() {
  const rows = await request(resource('templates'))
  return heading('Business tools', 'Register references to templates that have been approved in WhatsApp Manager.', canAdmin() ?
    button('Register template', { icon: 'plus', primary: true, 'data-click': 'template' }) : '') +
    card('Message templates', rows.length ? table(['Template','Locale','Body preview','Variables',''], rows.map(row => [
      escape(row.name), escape(row.locale), escape(row.preview), row.variables, canAdmin() ?
        button('Retire reference', { 'data-click': 'remove-template', 'data-name': row.name, 'data-locale': row.locale }) : '—'
    ])) : empty('No template references', 'Register a template with its locale, exact body text and variable count.', 'box'))
}

async function workflows() {
  const rows = await request(resource('workflows'))
  return heading('Workflows', 'Match incoming messages and create replies for review.', button('New workflow', {
    icon: 'plus', primary: true, 'data-click': 'workflow'
  })) + card('Workflow versions', rows.length ? table(['Name','Version','Keyword','State',''], rows.map(row => [
    escape(row.name), row.version, escape(row.definition.keyword), chip(row.status), `<div class="actions">
      ${button('New version', { 'data-click': 'workflow', 'data-id': row.id, 'data-name': row.name,
        'data-keyword': row.definition.keyword, 'data-response': row.definition.response })}
      ${canAdmin() ? button(row.status === 'published' ? 'Pause' : 'Publish', { 'data-click': 'workflow-state',
        'data-id': row.id, 'data-state': row.status === 'published' ? 'paused' : 'published', 'data-version': row.version }) : ''}</div>`
  ])) : empty('No workflows yet', 'Create a keyword rule and test it with a sample message.', 'workflow'))
}

function commandCenter() {
  return heading('Command center', 'Turn a command into an editable message draft.') +
    card('Plan a message', `<form class="form-grid padded" data-form="command">
      ${area('Command', 'command', 'required maxlength="4600" placeholder="Send +15550102030: Your appointment is confirmed."')}
      <p class="notice">Use the format “Send +international-number: message”. You can edit the result before submitting it for review.</p>
      ${session.modelDrafting ? `<label class="checkbox"><input type="checkbox" name="useModel">
        Use a model to draft from my instructions</label><p class="muted">Drafting instructions are sent to the configured model provider.</p>` : ''}
      <p class="form-error" role="alert" hidden></p>${submit('Create draft', 'spark')}</form>`)
}

const manualPages = {
  '/groups': ['Groups', 'Request a reviewed handoff for group and community administration.', 'group_change'],
  '/publishing': ['Publishing', 'Prepare status or channel updates for an authorized publisher.', 'publish_status'],
  '/calls': ['Calls & voice', 'Prepare an operator handoff for an eligible call.', 'call']
}
function manualPage() {
  const [title, description, operation] = manualPages[location.pathname]
  return heading(title, description, link('/jobs', 'View jobs')) + card('Request a manual handoff',
    `<div class="record"><p>Include the target, instructions and any details the operator needs to confirm the result.</p>
    ${button('New handoff', { primary: true, icon: 'plus', 'data-click': 'manual', 'data-operation': operation })}</div>`)
}

async function handoffsPage() {
  const data = await request('/v1/accounts/' + enc(accountId) + '/capabilities')
  const rows = data.capabilities.filter(item => item.route === 'manual')
  return heading('WhatsApp handoffs', 'Prepare and review personal WhatsApp actions before opening them in the app.', link('/jobs', 'View jobs')) +
    card('Available actions', table(['Operation','Target',''], rows.map(row => [
      escape(row.name), row.directChat ? 'Chat or phone number' : 'Account, audience or setting',
      row.available ? button('Prepare', { 'aria-label': 'Prepare ' + row.name, 'data-click': 'manual', 'data-operation': row.id,
        'data-name': row.name, 'data-direct': String(row.directChat) }) : chip('unavailable')
    ])))
}

async function engines() {
  const data = await request('/v1/accounts/' + enc(accountId) + '/capabilities')
  const connected = data.mode === 'meta' ? (data.configured ? 'configured' : 'configuration_required') : data.mode
  return heading('Automation engines', 'Check how operations are routed for the selected account.') +
    card('Capability registry', table(['Capability','Route','Availability'], [
      ['Business messaging', escape(data.mode === 'meta' ? 'Cloud API' : titleCase(data.mode)), chip(data.paused ? 'paused' : connected)],
      ...data.capabilities.map(row => [escape(row.name), { manual: 'Operator handoff', api: 'Cloud API', simulator: 'Simulator' }[row.route],
        chip(row.available ? 'available' : 'unavailable')])
    ]))
}

async function reports() {
  const range = Object.fromEntries([...qs()].filter(([key, value]) => ['from','to'].includes(key) && value))
  const data = await request(resource('reports', range))
  const exportUrl = resource('reports/export', range)
  const reportTable = rows => rows.length ? table(['State','Count'], rows.map(row => [chip(row.status ?? row.state), row.count])) :
    empty('No activity in this period', 'Select a date range that contains account activity.', 'report')
  return heading('Reports', 'Review job and delivery counts for the selected account.', `<a class="btn" href="${escape(exportUrl)}">Export CSV</a>`) +
    `<form class="filters card report-filter" data-form="filter">${formField('From (UTC)', 'from', 'type="date"', range.from)}
      ${formField('To, exclusive (UTC)', 'to', 'type="date"', range.to)}${button('Apply', { type: 'submit' })}</form>
    <p class="muted">Updated ${escape(date(data.asOf))}. Delivery counts use retained outbound records.</p>
    <div class="overview-grid">${card('Jobs by current state', reportTable(data.counts))}${card('Outbound delivery', reportTable(data.deliveries))}</div>`
}

async function auditPage() {
  const query = qs()
  const params = { q: query.get('q') ?? '' }
  if (query.get('before')) params.before = query.get('before')
  const rows = await request(resource('audit', params))
  const url = resource('audit/export', params)
  const next = rows.length >= 100 ? '/audit?' + new URLSearchParams({ ...params, before: rows.at(-1).seq }) : null
  return heading('Audit log', 'Inspect scoped activity and request references.',
    `<a class="btn" href="${escape(url)}">Export CSV</a>`) + card('Audit events', filters('Search events or targets') +
    (rows.length ? table(['Time','Actor','Event','Target','Request ID'], rows.map(row =>
      [escape(date(row.created)), escape(row.actor), escape(row.event), escape(row.target ?? '—'), escape(row.trace ?? '—')])) :
      empty('No matching events', 'Privileged actions for this account appear here.', 'audit')) +
    (next ? `<div class="pager">${link(next, 'Older events')}</div>` : ''))
}

async function settingsPage() {
  const data = await request('/v1/settings')
  session.stopped = data.stopped
  return heading('Settings', 'Configure message retention and workspace dispatch.') +
    card('Emergency stop', `<div class="record"><p>Pause new dispatch across this workspace. Already-started requests may still return a delivery result.</p>
      ${chip(data.stopped ? 'dispatch_paused' : 'active')}${canAdmin() ? button(data.stopped ? 'Resume dispatch' : 'Pause dispatch',
        { 'data-click': 'stop', 'data-state': data.stopped ? 'resume' : 'pause' }) : ''}</div>`) +
    card('Message retention', canAdmin() ? `<form class="form-grid padded" data-form="retention">
      ${formField('Retention in days', 'days', 'type="number" min="30" max="365" required', data.retention_days)}
      <p>Expired message copies, delivery receipts and media references are removed locally.</p>
      <p class="form-error" role="alert" hidden></p>${submit('Save retention')}</form>` :
      `<div class="record">${data.retention_days} days</div>`) +
    (canWrite() && currentAccount() ? card('WhatsApp settings', `<div class="record">${button('Request a settings handoff', {
      'data-click': 'manual', 'data-operation': 'privacy_setting'
    })}${button('Request an account access handoff', { 'data-click': 'manual', 'data-operation': 'account_security' })}</div>`) : '')
}

function workspacePage() {
  return heading('Workspace', 'Review your access or sign out to switch workspaces.') +
    card('Your session', `<div class="record"><dl><div><dt>Workspace</dt><dd>${escape(session.user.workspace)}</dd></div>
      <div><dt>User</dt><dd>${escape(session.user.id)}</dd></div><div><dt>Role</dt><dd>${escape(titleCase(session.user.role))}</dd></div></dl>
      ${button('Sign out', { 'data-click': 'logout' })}</div>`) + (canAdmin() ?
      card('Workspace sessions', `<form class="form-grid padded" data-form="revoke">
        ${formField('Username to sign out', 'username', 'required maxlength="100"')}
        <p class="form-error" role="alert" hidden></p>${submit('Revoke sessions')}</form>`) : '')
}

const views = new Map([
  ['/', overview], ['/accounts', accountPage], ['/workspace', workspacePage], ['/inbox', inbox], ['/contacts', contacts],
  ['/media', mediaPage], ['/jobs', jobs], ['/approvals', () => jobs(true)], ['/business', business], ['/workflows', workflows],
  ['/assistant', commandCenter], ['/handoffs', handoffsPage], ...Object.keys(manualPages).map(path => [path, manualPage]), ['/engines', engines],
  ['/reports', reports], ['/audit', auditPage], ['/settings', settingsPage]
])

async function syncAccounts() {
  accounts = await request('/v1/accounts')
  const stored = localStorage.getItem('account:' + session.user.workspace)
  accountId = accounts.some(item => item.id === stored) ? stored : accounts[0]?.id ?? ''
}

async function render(focus = false) {
  const version = ++viewVersion
  if (!session) {
    const mode = await request('/v1/mode').catch(() => ({ demo: false }))
    if (version === viewVersion) loginView(mode.demo)
    return
  }
  const path = location.pathname
  if (path === '/login') return navigate('/', true)
  const page = views.get(path)
  const current = routes.get(path)
  document.title = (current?.label ?? 'Workspace') + ' · Automation OS'
  if (!root.querySelector('.layout')) shell('<p class="notice">Loading workspace…</p>', true)
  else root.querySelector('main')?.setAttribute('aria-busy', 'true')
  try {
    let content
    if (!page) content = empty('Page not found', 'Choose a page from the workspace navigation.')
    else if (!allowedPath(path)) content = empty('Access restricted', 'Your role does not have access to this page.', 'shield')
    else if (!accountId && !['/accounts','/workspace','/settings','/audit'].includes(path)) {
      content = heading(current.label, 'Select an account to use this page.') +
        card('Account needed', empty('No accounts available', canAdmin() ? 'Open Accounts to configure a connection.' : 'Your workspace has no assigned accounts.', 'engine'),
          canAdmin() ? link('/accounts', 'Open accounts') : '')
    } else content = await page()
    if (version !== viewVersion) return
    available = navigator.onLine
    shell(content)
    if (focus) root.querySelector('main')?.focus()
  } catch (error) {
    if (version !== viewVersion) return
    if (error.status === 401) {
      session = null
      return navigate('/login', true)
    }
    available = false
    shell(heading(current?.label ?? 'Workspace', 'Unable to load this view.', button('Try again', { 'data-click': 'refresh' })) +
      card('Request failed', empty(errorText(error), 'Refresh the page or choose another workspace view.', 'warning')))
  }
}

function dialog(title, fields, label, kind, data = {}) {
  const previous = activeDialog?.invoker ?? document.activeElement
  activeDialog?.node.close()
  const node = document.createElement('dialog')
  node.className = 'dialog'
  node.setAttribute('aria-labelledby', 'dialog-title')
  node.innerHTML = `<header><h2 id="dialog-title">${escape(title)}</h2><button type="button" class="icon-button" data-click="close" aria-label="Close">${svg('close')}</button></header>
    <form class="form-grid" data-form="${kind}">${fields}<p role="alert" class="form-error" hidden></p>
    <footer>${button(label ? 'Cancel' : 'Close', { 'data-click': 'close' })}${label ? submit(label) : ''}</footer></form>`
  document.body.append(node)
  activeDialog = { node, invoker: previous, data }
  node.addEventListener('close', () => {
    node.remove()
    if (activeDialog?.node !== node) return
    activeDialog = null
    if (previous?.isConnected) previous.focus()
  })
  node.showModal()
}

const scheduling = () => `<div class="field-row">
  ${formField('Scheduled time (optional)', 'due', 'type="datetime-local"')}
  ${formField('Time zone', 'timezone', 'required readonly', localZone)}</div>`
async function compose(phone = '', text = '', reply = '', reaction = false) {
  if (!canMessage()) throw new Error('Select a Business Cloud API or simulator account to send messages.')
  const [templates, media] = await Promise.all([request(resource('templates')), request(resource('media'))])
  dialog('Draft a message', `${formField('Recipient (international digits)', 'phone', 'required inputmode="numeric" pattern="[1-9][0-9]{6,14}"', phone)}
    ${reply ? `<p class="notice">Quoting message ${escape(reply)}</p>` : ''}
    ${select('Message type', 'kind', [['text','Text'], ['template','Approved template'], ['media','Media'],
      ...(reply ? [['reaction','Reaction']] : [['buttons','Reply buttons'], ['list','List menu'], ['location','Location pin']])],
      reaction ? 'reaction' : 'text')}
    <div data-kind="text">${area('Message', 'text', 'maxlength="4096" required', text)}</div>
    <div data-kind="template" hidden>${select('Template', 'template', [['','Choose a template'], ...templates.map(row =>
      [row.name + ':' + row.locale, row.name + ' · ' + row.locale])])}${area('Body variables, one per line', 'variables', 'maxlength="10240"')}</div>
    <div data-kind="media" hidden>${select('Media asset', 'media', [['','Choose an asset'], ...media.map(row =>
      [row.id, row.filename + ' · ' + row.kind])])}</div>
    <div data-kind="buttons" hidden>${area('Message', 'text', 'required maxlength="1024"')}
      ${area('One to three reply choices, one per line (20 characters each)', 'options', 'required maxlength="64"')}</div>
    <div data-kind="list" hidden>${area('Message', 'text', 'required maxlength="1024"')}
      ${formField('Open menu button label', 'button', 'required maxlength="20"')}
      ${area('Up to ten list entries, one per line (24 characters each)', 'options', 'required maxlength="255"')}</div>
    <div data-kind="location" hidden>${formField('Place name (optional)', 'name', 'maxlength="100"')}
      ${formField('Latitude', 'latitude', 'type="number" step="any" min="-90" max="90" required')}
      ${formField('Longitude', 'longitude', 'type="number" step="any" min="-180" max="180" required')}</div>
    <div data-kind="reaction" hidden>${select('Emoji', 'emoji', [['👍','👍'],['❤️','❤️'],['😂','😂'],['😮','😮'],['😢','😢'],['🙏','🙏'],['','Remove reaction']], '👍')}</div>
    ${scheduling()}`, 'Submit for review', 'compose',
  { reply, media, idempotency: crypto.randomUUID() })
  updateMessageType(activeDialog.node, reaction ? 'reaction' : 'text')
}

function dateForInput(value) {
  if (!value) return undefined
  const parsed = new Date(value)
  if (!Number.isFinite(parsed.valueOf())) throw new Error('Enter a valid scheduled time.')
  const values = [parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate(), parsed.getHours(), parsed.getMinutes()]
  const [year, month, day, hour, minute] = values.map(value => String(value).padStart(2, '0'))
  if (`${year}-${month}-${day}T${hour}:${minute}` !== value) throw new Error('Choose a valid time in your time zone.')
  return parsed.toISOString()
}

async function submitJob(fields, action, data) {
  const body = { action, timezone: fields.timezone, due: dateForInput(fields.due) }
  return request(resource('jobs'), 'POST', body, { 'Idempotency-Key': data.idempotency })
}

async function onClick(e) {
  const anchor = e.target.closest('a[data-route]')
  if (anchor && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
    e.preventDefault()
    return navigate(anchor.pathname + anchor.search)
  }
  const el = e.target.closest('[data-click]')
  if (!el) return
  const { click, id, phone, name, label, consent, source, operation, state, version, locale, decision, keyword, response } = el.dataset
  if (click === 'close') return activeDialog?.node.close()
  if (click === 'menu') {
    folderOpen = !folderOpen
    document.querySelector('.sidebar')?.classList.toggle('open', folderOpen)
    el.setAttribute('aria-expanded', folderOpen)
    return
  }
  if (click === 'refresh') {
    session = await request('/v1/session')
    await syncAccounts()
    return render()
  }
  if (click === 'logout') {
    await request('/v1/session', 'DELETE')
    session = null
    accounts = []
    return navigate('/login', true)
  }
  if (!available || !navigator.onLine) throw new Error('Connection unavailable. Refresh the workspace before making changes.')
  if (['compose','quote','react'].includes(click)) return compose(phone, '', click !== 'compose' ? id : '', click === 'react')
  if (click === 'add-account') return dialog('Add an account',
    formField('Display name', 'name', 'required maxlength="100"') +
    select('Provider', 'mode', [[session.demo ? 'simulator' : 'meta', session.demo ? 'Simulator' : 'Meta Cloud API'], ['manual','Manual handoff']]) +
    (session.demo ? '' : formField('Meta phone number ID (Cloud API only)', 'phoneId', 'inputmode="numeric" pattern="[0-9]{1,25}"') +
      formField('WhatsApp Business Account ID (Cloud API only)', 'businessId', 'inputmode="numeric" pattern="[0-9]{1,25}"')),
  'Add account', 'add-account')
  if (click === 'probe') {
    await request('/v1/accounts/' + enc(id) + '/probe', 'POST', {})
    return notify('Connection verified.')
  }
  if (click === 'account-state') {
    const row = accounts.find(account => account.id === id)
    return dialog(row.paused ? 'Resume the account' : 'Pause the account',
      `<p>${escape(row.name)} will ${row.paused ? 'be eligible for dispatch again.' : 'stop accepting new dispatches.'}</p>`,
    row.paused ? 'Resume account' : 'Pause account', 'account-state', { id, paused: !row.paused })
  }
  if (click === 'consent-history') {
    const entries = await request(resource('contacts/' + enc(id) + '/consent'))
    return dialog('Consent history for +' + id, entries.length
      ? `<div class="table-wrap">${table(['Effective','Consent','Source','Actor'], entries.map(row => [
        escape(date(row.effective_at)), chip(row.consent), escape(row.source), escape(row.actor)
      ]))}</div>` : '<p>Current consent is shown on the contact. New decisions will appear here.</p>', null, 'consent-history')
  }
  if (click === 'contact') return dialog(id ? 'Edit contact' : 'Add contact',
    formField('International phone number', 'phone', 'required inputmode="numeric" pattern="[1-9][0-9]{6,14}"' + (id ? ' readonly' : ''), id) +
    formField('Name', 'name', 'maxlength="100"', name) + formField('Label', 'label', 'maxlength="50"', label) +
    select('Consent', 'consent', [['','Keep current state'],['opted_in','Opted in'],['opted_out','Opted out'],['unknown','Unknown']], '') +
    formField('Consent evidence (required for changes)', 'source', 'maxlength="180"', source) +
    (consent ? `<p class="muted">Current consent ${chip(consent)}</p>` : ''), 'Save contact', 'contact')
  if (click === 'import') return dialog('Import contacts',
    area('Contact records (JSON array)', 'records', 'required placeholder=\'[{"phone":"15550102030","name":"Aisha Malik"}]\'') +
    '<p>Include phone, name and an optional label on each record. Enter up to 100 contacts.</p>', 'Import', 'import')
  if (click === 'simulate') return dialog('Simulate an incoming message',
    formField('International phone number', 'phone', 'required inputmode="numeric" pattern="[1-9][0-9]{6,14}"', phone) +
    area('Message', 'text', 'required maxlength="4096"'), 'Receive simulation', 'simulate')
  if (click === 'thread-settings') {
    const { contact } = await request(resource('conversations/' + enc(id)))
    return dialog('Conversation settings', select('Status', 'state',
      [['open','Open'],['resolved','Resolved'],['archived','Archived'],['pinned','Pinned']], contact.state) +
      formField('Assignee username', 'assignee', 'maxlength="100"', contact.assignee) +
      select('Unread', 'unread', [['yes','Unread'],['no','Read']], contact.unread ? 'yes' : 'no'), 'Save settings', 'thread', { id })
  }
  if (click === 'decision') return dialog(titleCase(decision) + ' action',
    `<p>Record the decision for job <strong>${escape(id)}</strong>.</p>`, titleCase(decision), 'decision', { id, decision })
  if (click === 'cancel') return dialog('Cancel this job', '<p>The queued action will be cancelled.</p>', 'Cancel job', 'cancel', { id })
  if (click === 'complete') return dialog('Record manual completion',
    area('Evidence', 'evidence', 'maxlength="500" required'), 'Record completion', 'complete', { id })
  if (click === 'manual') {
    const direct = el.dataset.direct === 'true' || operation === 'personal_message' || operation === 'call'
    return dialog(name || 'Draft a manual handoff', formField('Target', 'target', 'required maxlength="160"', phone ? '+' + phone : '') +
      (direct ? formField('International phone number', 'phone',
        'inputmode="numeric" pattern="[1-9][0-9]{6,14}"' + (operation === 'personal_message' ? ' required' : ''), phone) : '') +
      area(operation === 'personal_message' ? 'Message draft' : 'Instructions', 'text', 'required maxlength="1024"') + scheduling(),
    'Submit for review', 'manual', { operation, idempotency: crypto.randomUUID() })
  }
  if (click === 'media') return dialog('Upload an asset',
    '<label>File<input type="file" name="file" accept="image/jpeg,image/png,application/pdf,video/mp4,audio/mp4" required></label>',
  'Upload', 'media')
  if (click === 'remove-media') return dialog('Remove the media reference',
    '<p>This removes the selected asset from the local library.</p>', 'Remove reference', 'remove-media', { id })
  if (click === 'template') return dialog('Register an approved template',
    formField('Template name', 'name', 'required maxlength="100" pattern="[a-z0-9_]+"') +
    formField('Locale', 'locale', 'required maxlength="6"', 'en_US') +
    area('Exact template body', 'preview', 'required maxlength="4096"') +
    formField('Body variable count', 'variables', 'type="number" required min="0" max="20"', '0'),
  'Register template', 'template')
  if (click === 'remove-template') return dialog('Retire the template reference',
    `<p>Pending jobs using ${escape(name)} (${escape(locale)}) will be cancelled.</p>`, 'Retire template', 'remove-template', { name, locale })
  if (click === 'workflow') return dialog(id ? 'Draft a new version' : 'Create workflow',
    formField('Workflow name', 'name', 'required maxlength="100"', name) +
    formField('Incoming text contains', 'keyword', 'required maxlength="128"', keyword) +
    area('Draft reply', 'response', 'required maxlength="4096"', response) +
    area('Sample incoming message', 'sample', 'maxlength="4096"') +
    button('Test match', { 'data-click': 'workflow-test' }), 'Save draft', 'workflow', { id })
  if (click === 'workflow-test') {
    const fields = Object.fromEntries(new FormData(el.closest('form')))
    const { matched } = await request(resource('workflows/test'), 'POST', fields)
    return notify(matched ? 'Sample matched. A draft would be created for an eligible recipient.' : 'Sample did not match.')
  }
  if (click === 'workflow-state') return dialog(state === 'paused' ? 'Pause workflow version' : 'Publish workflow version',
    `<p>Version ${escape(version)} will ${state === 'paused' ? 'stop matching new incoming messages.' : 'create reviewable drafts for eligible incoming messages.'}</p>`,
    state === 'paused' ? 'Pause workflow' : 'Publish workflow', 'workflow-state', { id, status: state, version: Number(version) })
  if (click === 'stop') return dialog(state === 'pause' ? 'Pause workspace dispatch' : 'Resume workspace dispatch',
    `<p>Apply to the ${escape(session.user.workspace)} workspace and all of its accounts.</p>`,
    state === 'pause' ? 'Pause dispatch' : 'Resume dispatch', 'stop', { stopped: state === 'pause' })
}

async function perform(form, fields, data) {
  switch (form.dataset.form) {
    case 'login':
      await request('/v1/login', 'POST', fields)
      session = await request('/v1/session')
      await syncAccounts()
      navigate('/', true)
      return
    case 'filter': {
      const params = new URLSearchParams(Object.entries(fields).filter(([, value]) => value))
      navigate(location.pathname + (params.size ? '?' + params : ''))
      return
    }
    case 'compose': {
      let action = { kind: fields.kind, phone: fields.phone, reply: data.reply || undefined }
      if (fields.kind === 'text') action.text = fields.text
      if (['buttons','list'].includes(fields.kind)) {
        action.text = fields.text
        action.options = fields.options.split(/\r?\n/).filter(value => value.trim())
        if (fields.kind === 'list') action.button = fields.button
      }
      if (fields.kind === 'location') {
        Object.assign(action, { latitude: Number(fields.latitude), longitude: Number(fields.longitude), name: fields.name || undefined })
      }
      if (fields.kind === 'reaction') action.emoji = fields.emoji
      if (fields.kind === 'template') {
        const [template, locale] = fields.template.split(':')
        action = { ...action, template, locale, variables: fields.variables ? fields.variables.split(/\r?\n/).map(value => value.trim()) : [] }
      }
      if (fields.kind === 'media') {
        const selected = data.media.find(row => row.id === fields.media)
        if (!selected) throw new Error('Choose an uploaded asset.')
        action = { ...action, kind: selected.kind, media: selected.id }
      }
      const job = await submitJob(fields, action, data)
      activeDialog?.node.close()
      navigate('/jobs?id=' + enc(job.id))
      return 'Message submitted for review.'
    }
    case 'manual': {
      const job = await submitJob(fields, { kind: 'manual', operation: data.operation, target: fields.target, text: fields.text, phone: fields.phone || undefined }, data)
      activeDialog?.node.close()
      navigate('/jobs?id=' + enc(job.id))
      return 'Handoff submitted for review.'
    }
    case 'add-account':
      await request('/v1/accounts', 'POST', fields)
      await syncAccounts()
      return 'Account added.'
    case 'account-state':
      await request('/v1/accounts/' + enc(data.id) + '/state', 'PATCH', { paused: data.paused })
      await syncAccounts()
      return 'Account updated.'
    case 'contact':
      if (!fields.consent) {
        delete fields.consent
        delete fields.source
      }
      await request(resource('contacts'), 'POST', fields)
      return 'Contact saved.'
    case 'import': {
      let list
      try { list = JSON.parse(fields.records) } catch { throw new Error('Enter a valid JSON array.') }
      if (!Array.isArray(list)) throw new Error('Enter a valid JSON array.')
      const result = await request(resource('contacts'), 'POST', { contacts: list })
      return `${result.count} contacts saved.`
    }
    case 'simulate':
      await request(resource('simulate'), 'POST', fields)
      return 'Incoming message received.'
    case 'thread':
      await request(resource('conversations/' + enc(data.id)), 'PATCH', { ...fields, unread: fields.unread === 'yes' })
      return 'Conversation updated.'
    case 'decision':
      await request('/v1/approvals/' + enc(data.id) + '/decision', 'POST', { decision: data.decision })
      return 'Review decision recorded.'
    case 'cancel':
    case 'complete':
      await request('/v1/jobs/' + enc(data.id) + '/' + form.dataset.form, 'POST', fields)
      return form.dataset.form === 'cancel' ? 'Job cancelled.' : 'Completion recorded.'
    case 'media':
      await request(resource('media', { name: fields.file.name }), 'POST', fields.file)
      return 'Media uploaded.'
    case 'remove-media':
      await request(resource('media/' + enc(data.id)), 'DELETE')
      return 'Media reference removed.'
    case 'template':
      await request(resource('templates'), 'POST', { ...fields, variables: Number(fields.variables) })
      return 'Template registered.'
    case 'remove-template':
      await request(resource('templates'), 'DELETE', data)
      return 'Template reference retired.'
    case 'command': {
      const { proposed } = await request(resource('assistant'), 'POST', { ...fields, useModel: fields.useModel === 'on' })
      await compose(proposed.phone, proposed.text)
      return
    }
    case 'workflow':
      await request(resource('workflows' + (data.id ? '/' + enc(data.id) : '')), 'POST', fields)
      return 'Workflow draft saved.'
    case 'workflow-state':
      await request(resource('workflows/' + enc(data.id)), 'PATCH', { version: data.version, status: data.status })
      return 'Workflow state updated.'
    case 'stop':
      await request('/v1/settings', 'PATCH', data)
      return data.stopped ? 'Dispatch paused.' : 'Dispatch resumed.'
    case 'retention':
      await request('/v1/settings', 'PATCH', { retention_days: Number(fields.days) })
      return 'Retention updated.'
    case 'revoke':
      await request('/v1/sessions/' + enc(fields.username), 'DELETE')
      return 'Sessions revoked.'
  }
}

document.addEventListener('click', event => onClick(event).catch(error => {
  if (error.status === 401) render()
  notify(errorText(error), true)
}))
document.addEventListener('submit', async event => {
  const form = event.target.closest('form[data-form]')
  if (!form) return
  event.preventDefault()
  if (submitting || !form.querySelector('[type="submit"]')) return
  const errorArea = form.querySelector('.form-error')
  const submitButton = form.querySelector('[type="submit"]')
  if (errorArea) errorArea.hidden = true
  submitting = true
  const data = activeDialog?.node.contains(form) ? activeDialog.data : {}
  const fields = Object.fromEntries(new FormData(form))
  submitButton.disabled = true
  try {
    if ((!navigator.onLine || !available) && !['login','filter'].includes(form.dataset.form)) {
      throw new Error('Connection unavailable. Refresh the workspace before making changes.')
    }
    const message = await perform(form, fields, data)
    if (message) {
      if (activeDialog?.node.contains(form)) activeDialog.node.close()
      notify(message)
      if (!['compose','manual'].includes(form.dataset.form)) await render()
    }
  } catch (error) {
    if (errorArea) {
      errorArea.hidden = false
      errorArea.textContent = errorText(error)
    } else notify(errorText(error), true)
  } finally {
    submitting = false
    submitButton.disabled = false
  }
})
document.addEventListener('change', event => {
  const target = event.target
  if (target.id === 'account-scope') {
    accountId = target.value
    localStorage.setItem('account:' + session.user.workspace, accountId)
    navigate(location.pathname, true)
  }
  if (target.name === 'kind' && activeDialog) updateMessageType(activeDialog.node, target.value)
})
function updateMessageType(node, kind) {
  for (const container of node.querySelectorAll('[data-kind]')) {
    container.hidden = container.dataset.kind !== kind
    for (const element of container.querySelectorAll('input, select, textarea')) element.disabled = container.hidden
  }
}
addEventListener('popstate', () => render(true))
addEventListener('offline', () => {
  available = false
  notify('Connection lost. Refresh when you reconnect.', true)
})
addEventListener('online', () => notify('Connection restored. Refresh the workspace to resume.'))

try {
  session = await request('/v1/session')
  await syncAccounts()
} catch (error) {
  if (error.status !== 401) notify(errorText(error), true)
}
render()
