import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { configured, makeUser, service } from './helpers'

// The credit ledger and the AI choice (supabase/migrations/20261214000000_brain_and_credits.sql): only the server
// writes credits, a balance never goes below what was granted, and the rules hold under requests at the same time.
const suite = configured ? describe : describe.skip

const balance = async (id: string) => (await service().rpc('credit_balance', { p_account: id })).data as number
const grant = async (id: string, amount: number) => assert.equal((await service().rpc('credit_grant', { p_account: id, p_amount: amount, p_note: 'test', p_by: null })).error, null)
const hold = (id: string, amount: number) => service().rpc('credit_hold', { p_account: id, p_amount: amount, p_reason: 'test', p_ref: null })

suite('credits', () => {
  it('cannot be granted, held or written by the account itself', async () => {
    const chef = await makeUser()
    for (const [fn, args] of [
      ['credit_grant', { p_account: chef.id, p_amount: 100, p_note: 'free money', p_by: chef.id }],
      ['credit_hold', { p_account: chef.id, p_amount: 1, p_reason: 'x', p_ref: null }],
      ['credit_balance', { p_account: chef.id }],
    ] as const) {
      assert.ok((await chef.client.rpc(fn, args)).error, `${fn} is refused`)
    }
    assert.ok((await chef.client.from('credit_entries').insert({ account_id: chef.id, kind: 'grant', amount: 100 })).error, 'no writing entries directly')
    assert.ok((await chef.client.from('credit_settings').update({ value: 0 }).eq('key', 'cost.build').select()).data?.length !== 1, 'no changing prices')
    assert.equal(await balance(chef.id), 0)
  })

  it('holds, settles what was used and gives back the rest; settling or releasing twice changes nothing', async () => {
    const chef = await makeUser()
    await grant(chef.id, 10)
    const h = (await hold(chef.id, 6)).data as string
    assert.equal(await balance(chef.id), 4, 'held credits are not spendable')
    for (let i = 0; i < 2; i++) assert.equal((await service().rpc('credit_settle', { p_hold: h, p_amount: 1 })).error, null)
    assert.equal(await balance(chef.id), 9, 'only the 1 credit used is spent')

    const h2 = (await hold(chef.id, 5)).data as string
    for (let i = 0; i < 2; i++) assert.equal((await service().rpc('credit_release', { p_hold: h2 })).error, null)
    assert.equal(await balance(chef.id), 9, 'a released hold costs nothing')
    assert.equal((await service().rpc('credit_settle', { p_hold: h2, p_amount: 5 })).error, null)
    assert.equal(await balance(chef.id), 9, 'and cannot be charged after it was released')
  })

  it('refuses to hold more than the balance, and never lets two requests at once spend the same credits', async () => {
    const chef = await makeUser()
    await grant(chef.id, 10)
    assert.equal((await hold(chef.id, 11)).error?.code, 'FC001')
    const results = await Promise.all([hold(chef.id, 4), hold(chef.id, 4), hold(chef.id, 4)])
    assert.equal(results.filter((r) => !r.error).length, 2, 'two holds of 4 fit in 10, the third does not')
    assert.ok(results.some((r) => r.error?.code === 'FC001'))
    assert.equal(await balance(chef.id), 2)
  })

  it('never charges an administrator, but stops them at the daily safety ceiling', async () => {
    const admin = await makeUser({ role: 'admin' })
    assert.equal((await hold(admin.id, 5)).error, null, 'an administrator needs no credits')
    const ceiling = (await service().from('credit_settings').select('value').eq('key', 'admin.daily_ceiling').single()).data?.value as number
    assert.equal((await hold(admin.id, ceiling)).error?.code, 'FC002')
  })

  it('keeps the ledger as written: entries cannot be changed, and each person sees only their own', async () => {
    const a = await makeUser()
    const b = await makeUser()
    await grant(a.id, 3)
    const changed = await service().from('credit_entries').update({ amount: 1000 }).eq('account_id', a.id)
    assert.equal(changed.error?.code, 'FC009')
    assert.equal(((await a.client.from('credit_entries').select('amount')).data ?? []).length, 1)
    assert.equal(((await b.client.from('credit_entries').select('amount')).data ?? []).length, 0, 'b cannot see a’s credits')
    assert.equal((await b.client.from('credit_settings').select('key')).data?.length, 4, 'prices are readable by everyone signed in')
  })
})

suite('the AI choice and what each version records', () => {
  it('lets a person pick a known AI for themselves only', async () => {
    const chef = await makeUser()
    const other = await makeUser()
    assert.equal((await chef.client.from('profiles').update({ ai_provider: 'gemini' }).eq('id', chef.id)).error, null)
    assert.ok((await chef.client.from('profiles').update({ ai_provider: 'skynet' }).eq('id', chef.id)).error, 'an unknown AI is refused')
    await chef.client.from('profiles').update({ ai_provider: 'claude' }).eq('id', other.id)
    assert.equal((await service().from('profiles').select('ai_provider').eq('id', other.id).single()).data?.ai_provider, null, 'not someone else’s')
  })

  it('lets only the server write a version’s ingredients, provider and usage', async () => {
    const chef = await makeUser()
    const { data: dish } = await chef.client.from('dishes').insert({ title: 'Burger' }).select().single()
    const { data: v, error } = await service()
      .from('versions')
      .insert({ dish_id: dish!.id, number: 1, ingredients: ['Bun', 'Patty'], provider: 'gemini', ai_model: 'gemini-3.8-flash', ai_usage: { brain: { inputTokens: 1 } } })
      .select()
      .single()
    assert.equal(error, null)
    assert.ok((await chef.client.from('versions').update({ ingredients: [] }).eq('id', v!.id)).error, 'the chef cannot rewrite the ingredients')
    assert.ok((await chef.client.from('versions').update({ provider: 'mock' }).eq('id', v!.id)).error, 'nor who made it')
    assert.ok((await service().from('versions').insert({ dish_id: dish!.id, number: 2, provider: 'skynet' })).error, 'only known providers')
  })
})
