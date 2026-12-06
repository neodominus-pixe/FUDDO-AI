// The free stand-ins the studio uses while no OpenAI or Tripo key is set, so a burger looks like a burger when
// trying the flow: the burger photo and the model built from it in Blender (scripts/blender/burger.py); every other
// dish gets the default plate.

export type Sample = 'burger' | 'classic'

export const sampleFor = (text: string): Sample => (/burger/i.test(text) ? 'burger' : 'classic')

export const SAMPLE_IMAGE = {
  burger: { file: 'public/chef-samples/burger.webp', mime: 'image/webp' },
  classic: { file: 'public/hero/classic-centred.png', mime: 'image/png' },
} as const

export const SAMPLE_MODEL = { burger: 'public/models/burger.glb', classic: 'public/models/pizza.glb' } as const
