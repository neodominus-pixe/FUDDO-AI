import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { AiError, brainFor, decide, decideLocally, imageMakerFor, makeImage, parseGeminiDecision, sampleMode, toDecision } from '../../lib/chef/ai'
import { SCENARIOS } from '../brain/scenarios'

// The studio's brain: which provider answers, how every answer is checked, and the shared scenarios against the
// free samples. Every provider call here is a stand-in; nothing reaches Claude, OpenAI or Gemini.

const KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'CHEF_AI_PROVIDER'] as const
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
const realFetch = globalThis.fetch
let sent: Array<{ url: string; headers: Headers; body: string }> = []

function reply(status: number, body: unknown) {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url instanceof Request ? url.url : url), headers: new Headers(init?.headers ?? (url instanceof Request ? url.headers : undefined)), body: String(init?.body ?? '') })
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}
/** Answers each request with the next of these, in order. */
function replies(...answers: Array<[number, unknown]>) {
  globalThis.fetch = (async (url: string | URL | Request) => {
    sent.push({ url: String(url), headers: new Headers(), body: '' })
    const [status, body] = answers[Math.min(sent.length - 1, answers.length - 1)]
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}
const keys = (set: Partial<Record<(typeof KEYS)[number], string>>) => {
  for (const k of KEYS) delete process.env[k]
  Object.assign(process.env, set)
}

beforeEach(() => {
  sent = []
  keys({})
})
afterEach(() => {
  globalThis.fetch = realFetch
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

const ctx = { hasImage: true, hasPhoto: false, ingredients: ['Bun', 'Patty', 'Tomato', 'Bun'] }
const answer = (over: object = {}) => ({ action: 'change', reply: 'Done.', title: 'Burger', image_prompt: 'no tomato', ingredients: ['Bun', 'Patty', 'Bun'], change_note: 'Removed tomato', ...over })

describe('which AI answers', () => {
  it('uses free samples with no keys at all, or when told to, whatever the chef picked', () => {
    assert.equal(sampleMode(), true)
    assert.equal(brainFor('claude'), 'mock')
    keys({ GEMINI_API_KEY: 'g', CHEF_AI_PROVIDER: 'mock' })
    assert.equal(brainFor('gemini'), 'mock')
    assert.equal(imageMakerFor('mock'), 'mock')
  })

  it('uses the chef’s choice, or the first one set up when they have not chosen', () => {
    keys({ GEMINI_API_KEY: 'g', OPENAI_API_KEY: 'o' })
    assert.equal(brainFor('gemini'), 'gemini')
    assert.equal(brainFor(null), 'openai', 'Claude has no key, so the next in line answers')
  })

  it('never switches to another provider when the chosen one is not set up', () => {
    keys({ GEMINI_API_KEY: 'g' })
    assert.throws(() => brainFor('claude'), (e: unknown) => e instanceof AiError && e.status === 503 && /Claude is not set up/.test(e.message))
  })

  it('has OpenAI or Gemini draw for Claude, and says so when neither can', () => {
    keys({ ANTHROPIC_API_KEY: 'a', GEMINI_API_KEY: 'g' })
    assert.equal(imageMakerFor('claude'), 'gemini')
    keys({ ANTHROPIC_API_KEY: 'a', GEMINI_API_KEY: 'g', OPENAI_API_KEY: 'o' })
    assert.equal(imageMakerFor('claude'), 'openai')
    assert.equal(imageMakerFor('gemini'), 'gemini')
    keys({ ANTHROPIC_API_KEY: 'a' })
    assert.throws(() => imageMakerFor('claude'), /neither is set up/)
  })
})

describe('checking every answer', () => {
  it('keeps a well-formed answer', () => {
    assert.deepEqual(toDecision(answer(), ctx), { action: 'change', reply: 'Done.', title: 'Burger', imagePrompt: 'no tomato', ingredients: ['Bun', 'Patty', 'Bun'], changeNote: 'Removed tomato' })
  })

  it('turns a malformed answer, or one with extra fields, into a polite question that changes nothing', () => {
    for (const bad of [null, 'text', { ...answer(), extra: 'x' }, { ...answer(), action: 'delete' }, { ...answer(), ingredients: 'Bun' }]) {
      const d = toDecision(bad, ctx)
      assert.equal(d.action, 'question')
      assert.deepEqual(d.ingredients, ctx.ingredients)
    }
  })

  it('keeps a question’s ingredients as they were, and gives a new dish no change note', () => {
    assert.deepEqual(toDecision(answer({ action: 'question', ingredients: [] }), ctx).ingredients, ctx.ingredients)
    assert.equal(toDecision(answer({ action: 'new' }), ctx).changeNote, '')
  })

  it('caps the list and each name, and drops blank ones', () => {
    const d = toDecision(answer({ ingredients: ['  ', 'x'.repeat(100), ...Array.from({ length: 40 }, (_, i) => `I${i}`)] }), ctx)
    assert.equal(d.ingredients.length, 30)
    assert.equal(d.ingredients[0].length, 60)
  })
})

describe('the providers’ answers', () => {
  it('reads Gemini’s JSON, and a blocked prompt becomes a polite question', () => {
    const body = { candidates: [{ content: { parts: [{ text: JSON.stringify(answer()) }] } }] }
    assert.equal(parseGeminiDecision(body, ctx).changeNote, 'Removed tomato')
    assert.equal(parseGeminiDecision({ promptFeedback: { blockReason: 'SAFETY' } }, ctx).action, 'question')
  })

  it('sends Gemini the key as a header and counts its hidden reasoning as output', async () => {
    keys({ GEMINI_API_KEY: 'gm-test-not-real' })
    reply(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(answer()) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 20 } })
    const { decision, usage } = await decide('gemini', [], 'Remove tomato', ctx)
    assert.equal(decision.action, 'change')
    assert.deepEqual([usage.inputTokens, usage.outputTokens], [10, 25])
    assert.match(sent[0].url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/[^/]+:generateContent$/)
    assert.equal(sent[0].headers.get('x-goog-api-key'), 'gm-test-not-real')
  })

  it('tells the chef to turn on billing when a free Gemini key cannot draw', async () => {
    keys({ GEMINI_API_KEY: 'g' })
    reply(429, { error: { message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0' } })
    await assert.rejects(makeImage('gemini', 'a burger', [], 'u'), (e: unknown) => e instanceof AiError && e.status === 429 && /billing turned on/.test(e.message))
    assert.equal(sent.length, 1, 'a quota refusal is not retried')
  })

  it('asks Gemini once more when it is busy, and gets the answer', async () => {
    keys({ GEMINI_API_KEY: 'g' })
    const busy = { error: { message: 'This model is currently experiencing high demand. Please try again later.' } }
    replies([503, busy], [200, { candidates: [{ content: { parts: [{ text: JSON.stringify(answer()) }] } }] }])
    const { decision } = await decide('gemini', [], 'Remove tomato', ctx)
    assert.equal(decision.changeNote, 'Removed tomato')
    assert.equal(sent.length, 2)
  })

  it('gives up after the second busy answer and tells the chef why', async () => {
    keys({ GEMINI_API_KEY: 'g' })
    replies([503, { error: { message: 'This model is currently experiencing high demand.' } }])
    await assert.rejects(decide('gemini', [], 'x', ctx), (e: unknown) => e instanceof AiError && e.status === 503 && /high demand/.test(e.message))
    assert.equal(sent.length, 2, 'one retry, not more')
  })

  it('reads Claude’s structured answer and its token counts', async () => {
    keys({ ANTHROPIC_API_KEY: 'sk-ant-test-not-real' })
    reply(200, {
      id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(answer()) }],
      usage: { input_tokens: 120, output_tokens: 40 },
    })
    const { decision, usage } = await decide('claude', [], 'Remove tomato', ctx)
    assert.equal(decision.changeNote, 'Removed tomato')
    assert.deepEqual([usage.provider, usage.inputTokens, usage.outputTokens], ['claude', 120, 40])
    assert.match(sent[0].url, /^https:\/\/api\.anthropic\.com\/v1\/messages/)
    // The key travels only in a header (this SDK version sends it as a bearer token), never in the address.
    assert.equal(sent[0].headers.get('authorization') ?? sent[0].headers.get('x-api-key'), sent[0].headers.get('authorization') ? 'Bearer sk-ant-test-not-real' : 'sk-ant-test-not-real')
    assert.ok(!sent[0].url.includes('sk-ant'))
  })

  it('turns Claude’s safety refusal into a polite question, and its errors into a message for the chef', async () => {
    keys({ ANTHROPIC_API_KEY: 'k' })
    reply(200, { id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'refusal', content: [], usage: { input_tokens: 1, output_tokens: 0 } })
    assert.equal((await decide('claude', [], 'x', ctx)).decision.action, 'question')
    reply(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })
    await assert.rejects(decide('claude', [], 'x', ctx), (e: unknown) => e instanceof AiError && /did not accept the API key/.test(e.message))
  })
})

describe('the free samples', () => {
  it('remove and add ingredients by name, and say what changed', () => {
    const removed = decideLocally('Remove tomato', ctx)
    assert.deepEqual(removed.ingredients, ['Bun', 'Patty', 'Bun'])
    assert.equal(removed.changeNote, 'Removed tomato')
    const added = decideLocally('Add a fried egg', ctx)
    assert.equal(added.ingredients.at(-1), 'Fried egg')
    assert.equal(added.changeNote, 'Added fried egg')
  })

  for (const s of SCENARIOS.filter((x) => !x.realOnly)) {
    it(`pass the shared scenario: ${s.name}`, async () => {
      const { decision } = await decide('mock', s.history ?? [], s.message, s.context)
      assert.equal(s.check(decision), null, s.check(decision) ?? '')
    })
  }
})
