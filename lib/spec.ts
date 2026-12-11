import type { PlatingSpec } from './types'

// Twelve deliberately distinct plating directions rather than random combinations.
// Named directions matter: the consultant says "the negative-space one", not "number 7".
export const DIRECTIONS: Array<{ name: string; spec: Omit<PlatingSpec, 'id' | 'seed' | 'notes' | 'overrides'> }> = [
  { name: 'Classic centred',    spec: { composition: 'centered',       plate: 'round-white',   sauce: 'pooled',   height: 'medium', garnish: 'moderate' } },
  { name: 'Tall stack',         spec: { composition: 'stacked-tall',   plate: 'round-white',   sauce: 'dotted',   height: 'tall',   garnish: 'minimal' } },
  { name: 'Negative space',     spec: { composition: 'negative-space', plate: 'coupe-grey',    sauce: 'smeared',  height: 'low',    garnish: 'minimal' } },
  { name: 'Slate linear',       spec: { composition: 'linear',         plate: 'black-slate',   sauce: 'dotted',   height: 'low',    garnish: 'moderate' } },
  { name: 'Rustic board',       spec: { composition: 'scattered',      plate: 'wooden-board',  sauce: 'aside',    height: 'flat',   garnish: 'generous' } },
  { name: 'Bowl, pooled',       spec: { composition: 'centered',       plate: 'shallow-bowl',  sauce: 'pooled',   height: 'low',    garnish: 'moderate' } },
  { name: 'Off-centre drizzle', spec: { composition: 'off-center',     plate: 'square-white',  sauce: 'drizzled', height: 'medium', garnish: 'moderate' } },
  { name: 'Garden scatter',     spec: { composition: 'scattered',      plate: 'round-white',   sauce: 'dotted',   height: 'low',    garnish: 'generous' } },
  { name: 'Fine-dining smear',  spec: { composition: 'off-center',     plate: 'coupe-grey',    sauce: 'smeared',  height: 'medium', garnish: 'minimal' } },
  { name: 'Modern square',      spec: { composition: 'linear',         plate: 'square-white',  sauce: 'drizzled', height: 'medium', garnish: 'minimal' } },
  { name: 'Slate tall',         spec: { composition: 'stacked-tall',   plate: 'black-slate',   sauce: 'aside',    height: 'tall',   garnish: 'moderate' } },
  { name: 'Minimal centred',    spec: { composition: 'centered',       plate: 'coupe-grey',    sauce: 'none',     height: 'flat',   garnish: 'minimal' } },
]

