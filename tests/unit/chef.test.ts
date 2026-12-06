import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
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
