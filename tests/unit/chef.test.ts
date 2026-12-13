import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decideLocally, IMAGE_RULES, imagePrompt, makeImage, parseDecision } from '../../lib/chef/ai'
import { sampleFor } from '../../lib/chef/samples'
import { readTask } from '../../lib/chef/tripo'
import { groupByDay } from '../../lib/chef/types'

describe('chef studio history', () => {
  const now = new Date(2026, 11, 6, 15, 0)
  const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString()

  it('puts today’s dishes first and everything before midnight under Earlier, newest first', () => {
    const groups = groupByDay(
      [
        { id: 'old', updatedAt: at(4, 9) },
        { id: 'morning', updatedAt: at(6, 8) },
        { id: 'lastnight', updatedAt: at(5, 23) },
        { id: 'noon', updatedAt: at(6, 12) },
      ],
      now,
    )
    assert.deepEqual(groups.map((g) => [g.label, g.dishes.map((d) => d.id)]), [
      ['Today', ['noon', 'morning']],
      ['Earlier', ['lastnight', 'old']],
    ])
  })

  it('leaves out a group with nothing in it', () => {
    assert.deepEqual(groupByDay([{ id: 'a', updatedAt: at(6, 9) }], now).map((g) => g.label), ['Today'])
    assert.deepEqual(groupByDay([], now), [])
  })
})


describe('chef studio decisions', () => {
  const answer = (json: object) => ({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(json) }] }] })
  const full = (over: object) => ({ action: 'change', reply: 'More cheese.', title: 'Burger', image_prompt: 'more cheddar', ingredients: ['Bun', 'Cheddar'], change_note: 'Added cheddar', ...over })
  const onImage = { hasImage: true, hasPhoto: false, ingredients: ['Bun'] }

  it('reads the model’s decision out of a Responses API result', () => {
    assert.deepEqual(parseDecision(answer(full({})), onImage), {
      action: 'change',
      reply: 'More cheese.',
      title: 'Burger',
      imagePrompt: 'more cheddar',
      ingredients: ['Bun', 'Cheddar'],
      changeNote: 'Added cheddar',
    })
  })

  it('treats a change with no image to change as a new dish', () => {
    assert.equal(parseDecision(answer(full({ image_prompt: 'a burger' })), { ...onImage, hasImage: false }).action, 'new')
  })

  it('turns a refusal or an unreadable answer into a reply, never an image', () => {
    const refused = parseDecision({ output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'I can’t help with that.' }] }] }, onImage)
    assert.deepEqual(refused, { action: 'question', reply: 'I can’t help with that.', title: '', imagePrompt: '', ingredients: ['Bun'], changeNote: '' })
    assert.equal(parseDecision({ output: [] }, onImage).action, 'question')
    assert.equal(parseDecision(answer(full({ action: 'new', image_prompt: '  ' })), onImage).action, 'question', 'a dish needs a description')
  })

  it('without a key: a question mark asks, a message on an existing image changes it, otherwise a new dish', () => {
    const none = { hasImage: false, hasPhoto: false, ingredients: [] }
    assert.equal(decideLocally('Which wine goes with it?', onImage).action, 'question')
    assert.equal(decideLocally('Add more cheese', onImage).action, 'change')
    assert.equal(decideLocally('A beef burger', none).action, 'new')
    assert.equal(decideLocally('', { ...onImage, hasPhoto: true }).action, 'new', 'a photo starts a dish of its own')
  })

  it('always asks for one dish, the whole plate, a plain background and a three-quarter angle', () => {
    for (const p of [imagePrompt({ action: 'new', imagePrompt: 'A burger' }, false), imagePrompt({ action: 'change', imagePrompt: 'more cheese' }, true)]) {
      assert.ok(p.endsWith(IMAGE_RULES))
      assert.match(IMAGE_RULES, /One single dish/)
      assert.match(IMAGE_RULES, /whole plate visible/)
      assert.match(IMAGE_RULES, /plain light grey/)
      assert.match(IMAGE_RULES, /three-quarter angle/)
    }
    assert.match(imagePrompt({ action: 'change', imagePrompt: 'more cheese' }, true), /^Edit this dish: more cheese\. Do not change any other element/)
  })
})

describe('chef studio 3D builds', () => {
  it('reads a finished Tripo task: the model link and its cost', () => {
    assert.deepEqual(readTask({ code: 0, data: { status: 'success', progress: 100, output: { model_url: 'https://cdn/x.glb' }, cost_amount: '0.30' } }), {
      status: 'success',
      modelUrl: 'https://cdn/x.glb',
      costUsd: 0.3,
    })
  })

  it('keeps waiting on queued, running and statuses Tripo has not documented', () => {
    assert.deepEqual(readTask({ data: { status: 'queued', progress: 0 } }), { status: 'running', progress: 0 })
    assert.deepEqual(readTask({ data: { status: 'running', progress: 140 } }), { status: 'running', progress: 100 })
    assert.equal(readTask({ data: { status: 'unknown' } }).status, 'running')
  })

  it('reports a failure, a cancellation, and a model Tripo no longer keeps', () => {
    assert.deepEqual(readTask({ data: { status: 'failed', error_message: 'Image too dark' } }), { status: 'failed', error: 'Image too dark' })
    assert.equal(readTask({ data: { status: 'cancelled' } }).status, 'failed')
    assert.match((readTask({ data: { status: 'success', files_expired: true } }) as { error: string }).error, /7 days/)
  })
})

describe('the free stand-ins', () => {
  it('give a burger the burger and everything else the default plate', () => {
    assert.equal(sampleFor('A beef burger with cheddar'), 'burger')
    assert.equal(sampleFor('Classic Cheeseburger'), 'burger')
    assert.equal(sampleFor('Seared duck, celeriac'), 'classic')
  })

  it('draw the burger photo for a burger, hand a change back its own picture, and never call OpenAI', async () => {
    const was = { key: process.env.OPENAI_API_KEY, provider: process.env.CHEF_AI_PROVIDER }
    delete process.env.OPENAI_API_KEY
    delete process.env.CHEF_AI_PROVIDER
    try {
      const { picture: burger } = await makeImage('mock', 'a burger', [], 'u')
      assert.equal(burger.mime, 'image/webp')
      assert.equal(Buffer.from(burger.bytes.subarray(8, 12)).toString(), 'WEBP')
      assert.equal((await makeImage('mock', 'a tart', [], 'u')).picture.mime, 'image/png')
      const previous = { bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' as const }
      assert.equal((await makeImage('mock', 'add cheese', [previous], 'u')).picture.bytes, previous.bytes)
    } finally {
      if (was.key !== undefined) process.env.OPENAI_API_KEY = was.key
      if (was.provider !== undefined) process.env.CHEF_AI_PROVIDER = was.provider
    }
  })
})
