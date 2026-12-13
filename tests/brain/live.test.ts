import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decide, PROVIDER_NAMES, PROVIDERS } from '../../lib/chef/ai'
import { SCENARIOS } from './scenarios'

// The scenarios against the real providers: `npm run test:brain`. Costs a little money per run (decisions only, no
// images). A provider with no key in .env is skipped. A provider becomes pickable in Settings only once it passes.

const KEYS = { claude: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY' } as const

for (const provider of PROVIDERS) {
  const ready = Boolean(process.env[KEYS[provider]]?.trim())
  describe(`${PROVIDER_NAMES[provider]} brain`, { skip: ready ? false : `no ${KEYS[provider]} in .env` }, () => {
    for (const s of SCENARIOS) {
      it(s.name, async () => {
        const { decision, usage } = await decide(provider, s.history ?? [], s.message, s.context)
        console.info(`  ${usage.model}: ${usage.inputTokens} in, ${usage.outputTokens} out | ${decision.action} | ${decision.ingredients.join(', ')}`)
        assert.equal(s.check(decision), null, s.check(decision) ?? '')
      })
    }
  })
}
