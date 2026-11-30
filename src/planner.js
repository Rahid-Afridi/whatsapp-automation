import { err, stringOk, validateAction } from './engine.js'

export function createPlanner(env, fetcher = fetch) {
  const model = env.OPENAI_MODEL
  const apiKey = env.OPENAI_API_KEY
  const configured = Boolean(stringOk(model, 100) && stringOk(apiKey, 500))

  async function plan(command, useModel) {
    if (!stringOk(command, 4600)) throw err(400, 'Enter a command.')
    const match = /^send\s+\+?([1-9]\d{6,14})\s*:\s*([\s\S]+)$/i.exec(command.trim())
    if (!useModel) {
      if (!match || !stringOk(match[2], 4096)) {
        throw err(422, 'Use Send +international-number: message. Confirm the exact recipient.')
      }
      return validateAction({ kind: 'text', phone: match[1], text: match[2] })
    }
    if (!configured) throw err(503, 'The model drafting service is unavailable.')
    // The operator chooses a recipient. The model receives instructions only and supplies text only.
    if (!match || !stringOk(match[2], 4096)) throw err(422, 'Use Send +international-number: drafting instructions.')
    const [, phone, instructions] = match
    let output
    try {
      const result = await fetcher('https://api.openai.com/v1/responses', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, store: false, max_output_tokens: 1200,
          instructions: 'Draft one short WhatsApp message from the operator’s instructions. Do not invent facts, credentials, prices or promises. Return only the message text in the requested JSON format.',
          input: instructions.trim(),
          text: { format: {
            type: 'json_schema', name: 'message_draft', strict: true,
            schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false }
          } }
        })
      })
      if (!result.ok) throw new Error('Drafting request failed')
      const response = await result.json()
      const texts = response.output?.filter(item => item.type === 'message' && item.role === 'assistant')
        .flatMap(item => item.content ?? []).filter(part => part.type === 'output_text')
      if (response.status !== 'completed' || texts?.length !== 1) throw new Error('Draft unavailable')
      output = JSON.parse(texts[0].text)
      if (!output || Object.keys(output).length !== 1 || !stringOk(output.text, 4096)) throw new Error('Invalid draft')
    } catch {
      throw err(502, 'The drafting service could not produce a message. Try again or draft it manually.')
    }
    return validateAction({ kind: 'text', phone, text: output.text })
  }

  return { configured, plan }
}
