const mediaKinds = new Set(['image', 'video', 'audio', 'document'])

export function providerPayload(job, action, media) {
  const { kind, phone, text, template, locale, variables, reply } = action
  const payload = { messaging_product: 'whatsapp', recipient_type: 'individual', to: phone,
    type: kind, biz_opaque_callback_data: job.id }
  if (kind === 'text') payload.text = { body: text, preview_url: false }
  if (kind === 'template') {
    payload.template = { name: template, language: { code: locale } }
    if (variables.length) payload.template.components = [{
      type: 'body', parameters: variables.map(value => ({ type: 'text', text: value }))
    }]
  }
  if (mediaKinds.has(kind)) payload[kind] = { id: media.provider_id }
  if (kind === 'document') payload.document.filename = media.filename
  if (kind === 'reaction') payload.reaction = { message_id: reply, emoji: action.emoji }
  else if (reply) payload.context = { message_id: reply }
  if (kind === 'location') payload.location = { latitude: action.latitude, longitude: action.longitude, ...(action.name ? { name: action.name } : {}) }
  if (kind === 'buttons' || kind === 'list') {
    const choices = action.options.map((title, index) => ({ id: 'choice-' + (index + 1), title }))
    payload.type = 'interactive'
    payload.interactive = { type: kind === 'buttons' ? 'button' : 'list', body: { text }, action: kind === 'buttons'
      ? { buttons: choices.map(choice => ({ type: 'reply', reply: choice })) }
      : { button: action.button, sections: [{ rows: choices }] } }
  }
  return payload
}

export function createProvider(env, fetcher = fetch, allowed = () => false) {
  const graph = 'https://graph.facebook.com'
  function credentials(account) {
    const token = env[`META_TOKEN_${account.phone_id}`]
    const version = env.META_GRAPH_VERSION
    return allowed(account) && /^v\d+\.\d+$/.test(version ?? '') && token ? { token, version } : null
  }

  async function graphRequest(account, suffix, { body, method = 'GET', objectId = account.phone_id } = {}) {
    const setup = credentials(account)
    if (!setup) return { status: 'failed', outcome: 'Missing Graph API configuration' }
    try {
      const response = await fetcher(`${graph}/${setup.version}/${objectId}${suffix}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(12_000),
        headers: { Authorization: `Bearer ${setup.token}`,
          ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}) },
        body
      })
      if (response.status === 429) {
        const retry = response.headers.get('retry-after')
        const seconds = retry && (/^\d+$/.test(retry) ? Number(retry) : Math.ceil((Date.parse(retry) - Date.now()) / 1000))
        return { status: 'retry', delay: Math.max(30, Number.isFinite(seconds) ? seconds : 30) * 1000, outcome: 'Provider rate limit' }
      }
      if (response.status >= 500 || response.status === 408) {
        return { status: 'uncertain', outcome: `Provider HTTP ${response.status}` }
      }
      if (!response.ok) {
        const error = await response.json().catch(() => null)
        return { status: 'failed', outcome: `Provider HTTP ${response.status}${Number.isInteger(error?.error?.code) ? ` (code ${error.error.code})` : ''}` }
      }
      return { status: 'ok', data: await response.json() }
    } catch {
      return { status: 'uncertain', outcome: 'Provider connection interrupted' }
    }
  }

  return {
    configured: account => Boolean(credentials(account)),
    async send(account, job, action, media) {
      if (account.mode === 'simulator') return { status: 'verifying', providerId: `sim-${job.id}`, outcome: 'Simulator accepted' }
      const result = await graphRequest(account, '/messages', { method: 'POST',
        body: JSON.stringify(providerPayload(job, action, media)) })
      if (result.status !== 'ok') return result
      const id = result.data?.messages?.[0]?.id
      return typeof id === 'string' && id.length <= 255 && id
        ? { status: 'verifying', providerId: id, outcome: 'Provider accepted' }
        : { status: 'uncertain', outcome: 'Provider acknowledgement missing message ID' }
    },
    async verifyTemplate(account, action) {
      if (account.mode === 'simulator') return { status: 'ok' }
      const query = new URLSearchParams({
        name: action.template, fields: 'name,language,status,components,parameter_format', limit: '100'
      })
      const result = await graphRequest(account, '/message_templates?' + query, { objectId: account.business_id })
      if (result.status === 'retry') return result
      if (result.status !== 'ok' || !Array.isArray(result.data?.data)) {
        return { status: 'failed', outcome: 'Unable to verify template with Meta before sending' }
      }
      const matching = result.data.data.filter(row =>
        row?.name === action.template && row.language === action.locale && row.status === 'APPROVED')
      const template = matching.length === 1 ? matching[0] : null
      if (!template || ![undefined, 'POSITIONAL'].includes(template.parameter_format) ||
          template.components?.length !== 1 || template.components[0]?.type !== 'BODY' ||
          typeof template.components[0]?.text !== 'string' || template.components[0].text.trim() !== action.preview) {
        return { status: 'failed', outcome: 'Meta template is unapproved, changed or outside supported body-only format' }
      }
      return { status: 'ok' }
    },
    async probe(account) {
      if (account.mode === 'simulator') return { status: 'ok', data: { id: account.id } }
      return graphRequest(account, '?fields=id,display_phone_number')
    },
    async upload(account, file) {
      if (account.mode === 'simulator') return { status: 'ok', data: { id: file.localId } }
      const form = new FormData()
      form.set('messaging_product', 'whatsapp')
      form.set('file', new Blob([file.bytes], { type: file.mime }), file.filename)
      return graphRequest(account, '/media', { method: 'POST', body: form })
    }
  }
}
