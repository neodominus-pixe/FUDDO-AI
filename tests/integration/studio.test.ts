import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { anon, configured, makeUser, service, type TestUser } from './helpers'

// Phase 1 of the chef studio: each role signs in and cannot reach the other role's data.
const suite = configured ? describe : describe.skip

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
const png = () => new Blob([PNG], { type: 'image/png' })
const glb = () => new Blob([Uint8Array.from([0x67, 0x6c, 0x54, 0x46])], { type: 'model/gltf-binary' })

/** A chef's dish with one chat message and one version made by the server (as the generation route will). */
async function dishOf(chef: TestUser) {
  const { data: dish, error } = await chef.client.from('dishes').insert({ title: 'Classic cheeseburger' }).select().single()
  assert.equal(error, null)
  assert.equal((await chef.client.from('messages').insert({ dish_id: dish.id, sender: 'chef', text: 'A beef burger' })).error, null)
  const { data: version, error: vErr } = await service()
    .from('versions')
    .insert({ dish_id: dish.id, number: 1, prompt: 'A beef burger', image_path: `${chef.id}/${dish.id}/v1.png` })
    .select()
    .single()
  assert.equal(vErr, null)
  return { dish, version }
}

/** What the server does when Tripo finishes: the version gets its model and is ready to approve. */
async function finish(chef: TestUser, dishId: string, versionId: string) {
  const model = `${chef.id}/${dishId}/v1.glb`
  const done = await service().from('versions').update({ status: 'ready', model_path: model }).eq('id', versionId)
  assert.equal(done.error, null)
  return model
}

const rows = async (q: PromiseLike<{ data: unknown[] | null; error: unknown }>) => (await q).data?.length ?? 0

suite('chef studio: roles', () => {
  it('makes every new account a chef, and nobody can change their own role', async () => {
    const chef = await makeUser()
    const role = async (u: TestUser) => (await service().from('profiles').select('role').eq('id', u.id).single()).data?.role
    assert.equal(await role(chef), 'chef')

    await chef.client.from('profiles').update({ role: 'admin' }).eq('id', chef.id)
    await chef.client.from('profiles').update({ role: 'consultant' }).eq('id', chef.id)
    assert.equal(await role(chef), 'chef')

    const consultant = await makeUser({ role: 'consultant' })
    await consultant.client.from('profiles').update({ role: 'chef' }).eq('id', consultant.id)
    assert.equal(await role(consultant), 'consultant')
  })
})

suite('chef studio: chefs', () => {
  it('keeps one chef’s dishes, chat and versions away from another chef', async () => {
    const a = await makeUser()
    const b = await makeUser()
    const { dish, version } = await dishOf(a)

    assert.equal(await rows(a.client.from('dishes').select().eq('id', dish.id)), 1)
    assert.equal(await rows(a.client.from('messages').select().eq('dish_id', dish.id)), 1)
    assert.equal(await rows(a.client.from('versions').select().eq('id', version.id)), 1)

    assert.equal(await rows(b.client.from('dishes').select().eq('id', dish.id)), 0)
    assert.equal(await rows(b.client.from('messages').select().eq('dish_id', dish.id)), 0)
    assert.equal(await rows(b.client.from('versions').select().eq('id', version.id)), 0)
    assert.ok((await b.client.from('messages').insert({ dish_id: dish.id, sender: 'chef', text: 'hijack' })).error, 'no writing into another chef’s chat')
    assert.equal(await rows(b.client.from('dishes').delete().eq('id', dish.id).select()), 0, 'no deleting another chef’s dish')
    assert.equal(await rows(anon().from('dishes').select().eq('id', dish.id)), 0, 'visitors see nothing')
  })

  it('lets the server alone create versions and set their paid fields; the chef sets transform and approval', async () => {
    const chef = await makeUser()
    const { dish, version } = await dishOf(chef)

    assert.ok((await chef.client.from('versions').insert({ dish_id: dish.id, number: 2 })).error, 'a chef cannot create a version')
    assert.ok((await chef.client.from('versions').update({ status: 'ready', model_path: 'x.glb' }).eq('id', version.id)).error, 'nor fake a model')
    assert.ok((await chef.client.from('dishes').update({ chef_id: (await makeUser()).id }).eq('id', dish.id)).error, 'nor hand the dish to someone else')

    const moved = await chef.client.from('versions').update({ transform: { rotation: 90 } }).eq('id', version.id).select().single()
    assert.equal(moved.error, null)
    assert.deepEqual(moved.data.transform, { rotation: 90 })

    assert.ok((await chef.client.from('versions').update({ approved_at: new Date().toISOString() }).eq('id', version.id)).error, 'nothing to approve before the 3D model exists')
    await finish(chef, dish.id, version.id)
    assert.equal((await chef.client.from('versions').update({ approved_at: new Date().toISOString() }).eq('id', version.id)).error, null)
  })

  it('keeps a chat photo inside the chef’s own folder, and a version inside its own dish', async () => {
    const a = await makeUser()
    const b = await makeUser()
    const { dish } = await dishOf(a)
    const other = await dishOf(b)
    assert.ok((await a.client.from('messages').insert({ dish_id: dish.id, sender: 'chef', photo_path: `${b.id}/x.png` })).error)
    assert.ok((await service().from('versions').insert({ dish_id: dish.id, number: 2, parent_id: other.version.id })).error)
  })
})

suite('chef studio: consultants', () => {
  it('sees only approved versions and their dish title, never the chat, and cannot create dishes', async () => {
    const chef = await makeUser()
    const consultant = await makeUser({ role: 'consultant' })
    const { dish, version } = await dishOf(chef)

    assert.equal(await rows(consultant.client.from('versions').select().eq('id', version.id)), 0, 'not before approval')
    assert.equal(await rows(consultant.client.from('dishes').select().eq('id', dish.id)), 0)

    await finish(chef, dish.id, version.id)
    await chef.client.from('versions').update({ approved_at: new Date().toISOString() }).eq('id', version.id)

    assert.equal(await rows(consultant.client.from('versions').select().eq('id', version.id)), 1, 'visible once approved')
    assert.equal((await consultant.client.from('dishes').select('title').eq('id', dish.id).single()).data?.title, 'Classic cheeseburger')
    assert.equal(await rows(consultant.client.from('messages').select().eq('dish_id', dish.id)), 0, 'the chat stays private')
    assert.ok((await consultant.client.from('dishes').insert({ title: 'Mine' })).error, 'consultants do not make dishes')
    assert.ok((await consultant.client.from('versions').update({ approved_at: null }).eq('id', version.id).select()).data?.length !== 1, 'nor unapprove')

    await chef.client.from('versions').update({ approved_at: null }).eq('id', version.id)
    assert.equal(await rows(consultant.client.from('versions').select().eq('id', version.id)), 0, 'gone again once unapproved')
  })

  it('picks approved versions only, sees only their own picks, and the chef sees the picks on their dish', async () => {
    const chef = await makeUser()
    const c1 = await makeUser({ role: 'consultant' })
    const c2 = await makeUser({ role: 'consultant' })
    const { dish, version } = await dishOf(chef)

    assert.ok((await c1.client.from('picks').insert({ version_id: version.id })).error, 'not before approval')

    await finish(chef, dish.id, version.id)
    await chef.client.from('versions').update({ approved_at: new Date().toISOString() }).eq('id', version.id)

    assert.equal((await c1.client.from('picks').insert({ version_id: version.id })).error, null)
    assert.ok((await c1.client.from('picks').insert({ version_id: version.id })).error, 'one pick per consultant per version')
    assert.ok((await c2.client.from('picks').insert({ version_id: version.id, consultant_id: c1.id })).error, 'no picking in someone else’s name')
    assert.equal(await rows(c2.client.from('picks').select().eq('version_id', version.id)), 0, 'another consultant’s pick is private')
    assert.equal(await rows(chef.client.from('picks').select().eq('version_id', version.id)), 1, 'the chef sees it')
    assert.ok((await chef.client.from('picks').insert({ version_id: version.id })).error, 'chefs do not pick')
  })
})

suite('chef studio: files', () => {
  it('keeps photos, images and models private to the chef until a version is approved', async () => {
    const chef = await makeUser()
    const other = await makeUser()
    const consultant = await makeUser({ role: 'consultant' })
    const { dish, version } = await dishOf(chef)
    const photo = `${chef.id}/${dish.id}/photo.png`
    const image = version.image_path as string

    assert.equal((await chef.client.storage.from('photos').upload(photo, png(), { contentType: 'image/png' })).error, null)
    assert.ok((await chef.client.storage.from('photos').upload(`${other.id}/x.png`, png(), { contentType: 'image/png' })).error, 'not into another chef’s folder')
    assert.ok((await chef.client.storage.from('images').upload(`${chef.id}/fake.png`, png(), { contentType: 'image/png' })).error, 'images are the server’s to write')
    assert.ok((await consultant.client.storage.from('photos').upload(`${consultant.id}/x.png`, png(), { contentType: 'image/png' })).error, 'consultants upload nothing')

    const svc = service()
    assert.equal((await svc.storage.from('images').upload(image, png(), { contentType: 'image/png' })).error, null)
    const model = await finish(chef, dish.id, version.id)
    assert.equal((await svc.storage.from('models').upload(model, glb(), { contentType: 'model/gltf-binary' })).error, null)

    assert.equal((await chef.client.storage.from('photos').download(photo)).error, null, 'the chef reads their photo')
    assert.equal((await chef.client.storage.from('images').download(image)).error, null, 'and their image')
    assert.ok((await other.client.storage.from('photos').download(photo)).error, 'another chef cannot')
    assert.ok((await other.client.storage.from('images').download(image)).error)
    assert.ok((await consultant.client.storage.from('images').download(image)).error, 'a consultant cannot, before approval')
    assert.ok((await anon().storage.from('images').download(image)).error, 'nor can a visitor')

    await chef.client.from('versions').update({ approved_at: new Date().toISOString() }).eq('id', version.id)
    assert.equal((await consultant.client.storage.from('images').download(image)).error, null, 'after approval: the image')
    assert.equal((await consultant.client.storage.from('models').download(model)).error, null, 'and the model')
    assert.ok((await consultant.client.storage.from('photos').download(photo)).error, 'but never the chef’s photos')
  })
})
