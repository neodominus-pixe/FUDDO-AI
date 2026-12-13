import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { makeImage, OpenAIError } from '../../lib/chef/ai'
import { startModel, TripoError } from '../../lib/chef/tripo'

// What the chef is told when the paid services refuse: empty credits, rate limits, a refused image, no answer.
// Every call here is a stand-in; nothing reaches OpenAI or Tripo.

const realFetch = globalThis.fetch
const env = { OPENAI_API_KEY: process.env.OPENAI_API_KEY, TRIPO_API_KEY: process.env.TRIPO_API_KEY, CHEF_AI_PROVIDER: process.env.CHEF_AI_PROVIDER, TRIPO_PROVIDER: process.env.TRIPO_PROVIDER }
let calls: Array<{ url: string; headers: Record<string, string> }> = []

function answer(status: number, body: unknown) {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> })
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
}

beforeEach(() => {
  calls = []
  process.env.OPENAI_API_KEY = 'sk-test-not-real'
  process.env.TRIPO_API_KEY = 'tsk-test-not-real'
  delete process.env.CHEF_AI_PROVIDER
  delete process.env.TRIPO_PROVIDER
})
afterEach(() => {
  globalThis.fetch = realFetch
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
})

describe('a failed or refused dish image', () => {
  it('passes on OpenAI’s own words when the credits are empty', async () => {
    answer(402, { error: { message: 'Your billing hard limit has been reached.' } })
    await assert.rejects(makeImage('openai', 'a pizza', [], 'user-1'), (e: unknown) => e instanceof OpenAIError && e.status === 402 && /billing hard limit/.test(e.message))
  })

  it('says so when it is rate limited, even with no readable body', async () => {
    globalThis.fetch = (async () => new Response('nope', { status: 429 })) as typeof fetch
    await assert.rejects(makeImage('openai', 'a pizza', [], 'user-1'), (e: unknown) => e instanceof OpenAIError && e.status === 429 && /429/.test(e.message))
  })

  it('fails clearly when OpenAI answers without an image', async () => {
    answer(200, { data: [] })
    await assert.rejects(makeImage('openai', 'a pizza', [], 'user-1'), /no image/)
  })

  it('sends the key only to OpenAI, as a header, never in the address', async () => {
    answer(200, { data: [{ b64_json: Buffer.from('x').toString('base64') }] })
    await makeImage('openai', 'a pizza', [], 'user-1')
    assert.equal(calls.length, 1)
    assert.match(calls[0].url, /^https:\/\/api\.openai\.com\//)
    assert.ok(!calls[0].url.includes('sk-test'))
    assert.equal(calls[0].headers.Authorization, 'Bearer sk-test-not-real')
  })
})

describe('a failed or refused 3D build', () => {
  it('tells the chef when Tripo has no credits left, with Tripo’s suggestion', async () => {
    answer(403, { code: 2010, message: 'You do not have enough credits.', suggestion: 'Top up your balance.' })
    await assert.rejects(startModel('https://example.test/dish.png'), (e: unknown) => e instanceof TripoError && /not have enough credits\. Top up your balance\./.test(e.message))
  })

  it('treats an error code inside a 200 answer as a failure', async () => {
    answer(200, { code: 1001, message: 'Image could not be read.' })
    await assert.rejects(startModel('https://example.test/dish.png'), /could not be read/)
  })

  it('fails when Tripo accepts the request but returns no task', async () => {
    answer(200, { code: 0, data: {} })
    await assert.rejects(startModel('https://example.test/dish.png'), /did not return a task/)
  })

  it('sends the key only to Tripo, as a header', async () => {
    answer(200, { code: 0, data: { task_id: 't-1' } })
    assert.equal(await startModel('https://example.test/dish.png'), 't-1')
    assert.match(calls[0].url, /^https:\/\/openapi\.tripo3d\.ai\//)
    assert.ok(!calls[0].url.includes('tsk-test'))
    assert.equal(calls[0].headers.Authorization, 'Bearer tsk-test-not-real')
  })
})
