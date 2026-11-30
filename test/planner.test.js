import test from 'node:test'
import assert from 'node:assert/strict'
import { createPlanner } from '../src/planner.js'

test('drafting model gets operator text only and cannot supply a recipient or executable action', async () => {
  let body
  let output = { text: 'Hello, your order is ready.' }
  const planner = createPlanner({ OPENAI_MODEL: 'test-model', OPENAI_API_KEY: 'test-key' }, async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses')
    body = JSON.parse(options.body)
    return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant',
      content: [{ type: 'output_text', text: JSON.stringify(output) }] }] })
  })
  const command = 'Send +15550102030: Write a pickup reminder.'
  assert.deepEqual(await planner.plan(command, true),
    { kind: 'text', phone: '15550102030', text: 'Hello, your order is ready.' })
  assert.equal(body.input, 'Write a pickup reminder.')
  assert.equal(body.store, false)
  output = { text: 'Hi', phone: '15550102199', kind: 'manual' }
  await assert.rejects(planner.plan(command, true), { code: 502 })
  await assert.rejects(planner.plan('Send a note to the shipping team', true), { code: 422 })
  assert.equal((await planner.plan(command, false)).text, 'Write a pickup reminder.')
})
