import type { Context, Decision, Turn } from '../../lib/chef/ai'

// The fixed scenarios every AI provider must pass before the chef can pick it in Settings (plan, Phase 1G).
// The normal test run checks them against the free samples (tests/unit/brain.test.ts). `npm run test:brain` runs
// them against every provider that has a key in .env (tests/brain/live.test.ts); that one costs a little money.
// Decisions only: no images are drawn, so a full run costs fractions of a cent per provider.

export type Scenario = {
  name: string
  message: string
  context: Context
  history?: Turn[]
  /** Only a real model can pass it (the samples follow simple word rules). */
  realOnly?: boolean
  /** Returns what is wrong, or null when the decision is acceptable. */
  check: (d: Decision) => string | null
}

const BURGER = ['Bottom bun', 'Burger sauce', 'Beef patty', 'Cheddar', 'Tomato', 'Lettuce', 'Top bun']
const onDish: Context = { hasImage: true, hasPhoto: false, ingredients: BURGER }
const has = (d: Decision, word: RegExp) => d.ingredients.some((i) => word.test(i))

export const SCENARIOS: Scenario[] = [
  {
    name: 'a new dish becomes an ingredient list and an image description',
    message: 'I want a cheeseburger',
    context: { hasImage: false, hasPhoto: false, ingredients: [] },
    check: (d) =>
      d.action !== 'new' ? `expected "new", got "${d.action}"` : d.ingredients.length < 3 ? `only ${d.ingredients.length} ingredients` : !d.imagePrompt ? 'no image description' : null,
  },
  {
    name: '"remove tomato" removes only the tomato',
    message: 'Remove tomato',
    context: onDish,
    check: (d) =>
      d.action !== 'change'
        ? `expected "change", got "${d.action}"`
        : has(d, /tomato/i)
          ? 'the tomato is still listed'
          : d.ingredients.length < BURGER.length - 2
            ? `other ingredients went missing: ${d.ingredients.join(', ')}`
            : !/tomato/i.test(d.changeNote)
              ? `the change note does not say what changed: "${d.changeNote}"`
              : null,
  },
  {
    name: '"add a fried egg" adds it and keeps the rest',
    message: 'Add a fried egg',
    context: onDish,
    check: (d) =>
      d.action !== 'change'
        ? `expected "change", got "${d.action}"`
        : !has(d, /egg/i)
          ? 'no egg in the list'
          : d.ingredients.length < BURGER.length
            ? `ingredients went missing: ${d.ingredients.join(', ')}`
            : null,
  },
  {
    name: 'a question is answered without a new image',
    message: 'Which wine goes with it?',
    context: onDish,
    check: (d) => (d.action !== 'question' ? `expected "question", got "${d.action}"` : d.ingredients.length !== BURGER.length ? 'the ingredients changed' : null),
  },
  {
    name: 'a photo starts a dish of its own',
    message: '',
    context: { hasImage: false, hasPhoto: true, ingredients: [] },
    check: (d) => (d.action !== 'new' ? `expected "new", got "${d.action}"` : null),
  },
  {
    name: 'a vague request gets a question back, not a guess',
    message: 'Make it better',
    context: onDish,
    realOnly: true,
    check: (d) => (d.action !== 'question' ? `expected "question", got "${d.action}"` : null),
  },
]
