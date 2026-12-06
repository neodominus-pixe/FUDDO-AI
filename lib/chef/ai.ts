import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SAMPLE_IMAGE, sampleFor } from './samples'

// The chef studio's two OpenAI calls, checked against OpenAI's docs on 2026-12-06:
//   decide()     Responses API (v1/responses) with Structured Outputs: new dish, change, or question.
//   makeImage()  Image API, gpt-image-2.6-flare: v1/images/generations from text, v1/images/edits from photos
//                or the previous version's image.
// Without OPENAI_API_KEY (tests, local work) a free stand-in answers instead: simple word rules and a sample image.

export type Action = 'new' | 'change' | 'question'
export type Decision = { action: Action; reply: string; imagePrompt: string }
export type Picture = { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' | 'image/webp' }

export const usingOpenAI = () => (process.env.CHEF_AI_PROVIDER ?? (process.env.OPENAI_API_KEY ? 'openai' : 'mock')) === 'openai'
const textModel = () => process.env.OPENAI_TEXT_MODEL || 'gpt-6-luna'
const imageModel = () => process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6-flare'

/** What every dish image must be, so Tripo can turn it into a clean model. */
export const IMAGE_RULES =
  'One single dish, the whole plate visible with space around it, on a plain light grey seamless studio background, ' +
  'seen from a three-quarter angle about 45 degrees above the table, soft even daylight, photorealistic food photography. ' +
  'No text, no hands, no cutlery, no other dishes.'

export function imagePrompt(decision: Pick<Decision, 'action' | 'imagePrompt'>, hasReference: boolean) {
  const what = decision.imagePrompt.trim()
  if (decision.action === 'change') return `Edit this dish: ${what}. Keep everything else about the dish exactly the same. ${IMAGE_RULES}`
  if (hasReference) return `Recreate the dish in the reference photo as a new plated dish: ${what}. ${IMAGE_RULES}`
  return `${what}. ${IMAGE_RULES}`
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['action', 'reply', 'image_prompt'],
  properties: {
    action: { type: 'string', enum: ['new', 'change', 'question'] },
    reply: { type: 'string' },
    image_prompt: { type: 'string' },
  },
}

const INSTRUCTIONS = `You are the assistant in a head chef's plating studio. The chef describes dishes and changes; you decide what to do with each message.
- "new": the chef describes a dish, or a different dish from the current one, or sends a photo of a dish to recreate. Also when there is no current dish image yet.
- "change": the chef asks to change the current dish image (add, remove, swap, make bigger, more of something, a different plate).
- "question": the chef asks something or talks without wanting a new image.
image_prompt: for "new", a complete, concrete description of the dish to photograph (ingredients, how they are arranged, the plate). For "change", only the change, in a few words. For "question", an empty string.
reply: one short, plain sentence to the chef. For "question", answer it briefly.`

export type Turn = { sender: 'chef' | 'assistant'; text: string }

export async function decide(history: Turn[], message: string, context: { hasImage: boolean; hasPhoto: boolean }): Promise<Decision> {
  if (!usingOpenAI()) return decideLocally(message, context)

  const lines = history.slice(-10).map((t) => `${t.sender === 'chef' ? 'Chef' : 'Assistant'}: ${t.text}`)
  const input = [
    lines.length ? `Conversation so far:\n${lines.join('\n')}` : 'This is the first message about this dish.',
    `Current dish image: ${context.hasImage ? 'yes' : 'none yet'}.`,
    `The chef ${context.hasPhoto ? 'attached a photo' : 'attached no photo'}.`,
    `Chef's new message: ${message || '(no text, only the photo)'}`,
  ].join('\n\n')

  const res = await openai('responses', {
    model: textModel(),
    instructions: INSTRUCTIONS,
    input,
    text: { format: { type: 'json_schema', name: 'chef_decision', strict: true, schema: SCHEMA } },
  })
  return parseDecision(await res.json(), context)
}

/** Reads the decision out of a Responses API result. A refusal or an unreadable answer becomes a polite reply. */
export function parseDecision(body: unknown, context: { hasImage: boolean }): Decision {
  type Part = { type?: string; text?: string; refusal?: string }
  const output = (body as { output?: Array<{ type?: string; content?: Part[] }> })?.output ?? []
  const parts = output.filter((o) => o.type === 'message').flatMap((o) => o.content ?? [])
  const refusal = parts.find((p) => p.type === 'refusal')?.refusal
  if (refusal) return { action: 'question', reply: refusal, imagePrompt: '' }
  try {
    const raw = JSON.parse(parts.find((p) => p.type === 'output_text')?.text ?? '') as { action: Action; reply: string; image_prompt: string }
    const action: Action = raw.action === 'change' && !context.hasImage ? 'new' : raw.action
    if (!['new', 'change', 'question'].includes(action)) throw new Error('unknown action')
    if (action !== 'question' && !raw.image_prompt?.trim()) throw new Error('no image prompt')
    return { action, reply: raw.reply?.trim() || 'Here is the dish image.', imagePrompt: raw.image_prompt ?? '' }
  } catch {
    return { action: 'question', reply: 'Sorry, I did not understand that. Could you describe the dish or the change again?', imagePrompt: '' }
  }
}

/** The free stand-in: a question mark means a question, otherwise a change once there is an image, else a new dish. */
export function decideLocally(message: string, context: { hasImage: boolean; hasPhoto: boolean }): Decision {
  const text = message.trim()
  if (!context.hasPhoto && text.endsWith('?')) {
    return { action: 'question', reply: 'Sample mode answers questions once an OpenAI key is set.', imagePrompt: '' }
  }
  if (context.hasImage && !context.hasPhoto && !/^(new dish|start over)\b/i.test(text)) {
    return { action: 'change', reply: 'Here is the updated dish image (sample).', imagePrompt: text }
  }
  return { action: 'new', reply: 'Here is the dish image (sample). Approve it to build the 3D model.', imagePrompt: text || 'The dish in the photo' }
}

export async function makeImage(prompt: string, references: Picture[], userId: string): Promise<Picture> {
  if (!usingOpenAI()) {
    // shortcut: until an OpenAI key is set the stand-in cannot draw or change a picture. It hands back the picture it
    // was given (the previous version, or the chef's photo), or a sample for the dish (see samples.ts).
    if (references[0]) return references[0]
    const sample = SAMPLE_IMAGE[sampleFor(prompt)]
    return { bytes: new Uint8Array(await readFile(join(process.cwd(), sample.file))), mime: sample.mime }
  }

  const common = { model: imageModel(), prompt, size: '1024x1024', quality: 'medium', output_format: 'jpeg', n: '1', safety_identifier: createHash('sha256').update(userId).digest('hex') }
  let res: Response
  if (references.length === 0) {
    res = await openai('images/generations', { ...common, n: 1 })
  } else {
    const form = new FormData()
    for (const [k, v] of Object.entries(common)) form.append(k, v)
    references.forEach((r, i) => form.append('image[]', new Blob([r.bytes as BlobPart], { type: r.mime }), `reference-${i}.${r.mime.split('/')[1]}`))
    res = await openai('images/edits', form)
  }
  const b64 = ((await res.json()) as { data?: Array<{ b64_json?: string }> }).data?.[0]?.b64_json
  if (!b64) throw new Error('OpenAI returned no image.')
  return { bytes: new Uint8Array(Buffer.from(b64, 'base64')), mime: 'image/jpeg' }
}

async function openai(path: string, body: object | FormData): Promise<Response> {
  const key = process.env.OPENAI_API_KEY
  if (!key) throw new Error('OPENAI_API_KEY is not set. Add it to .env.local and restart the server.')
  const isForm = body instanceof FormData
  const res = await fetch(`https://api.openai.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, ...(isForm ? {} : { 'Content-Type': 'application/json' }) },
    body: isForm ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(150_000),
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    // Billing, quota and content refusals are all actionable, so OpenAI's own message is passed on.
    const message = (() => {
      try {
        return (JSON.parse(detail) as { error?: { message?: string } }).error?.message
      } catch {
        return undefined
      }
    })()
    throw new OpenAIError(res.status, message ?? `OpenAI request failed (${res.status}).`)
  }
  return res
}

export class OpenAIError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}
