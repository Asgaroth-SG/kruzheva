import assert from 'node:assert/strict'

const base = process.env.TEST_ORIGIN || 'http://localhost:39871'
const origin = base
async function request(path, method = 'GET', value, cookie = '') {
  const response = await fetch(base + path, { method, headers: { Origin: origin, ...(value ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: value ? JSON.stringify(value) : undefined })
  return { status: response.status, value: await response.json(), cookie: response.headers.get('set-cookie') }
}
const publicBefore = await request('/api/public')
assert.equal(publicBefore.status, 200)
assert.equal(publicBefore.value.workspace.events.length, 0)
assert.equal(publicBefore.value.workspace.venues.length, 0)
assert.equal((await request('/api/admin/state')).status, 401)
for (const shape of [null, [], 'reference']) {
  const response = await fetch(base + '/api/tickets/claim', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(shape),
  })
  assert.equal(response.status, 400)
}
const tooLarge = { note: 'x'.repeat(4100) }
const loginLimit = await request('/api/login', 'POST', tooLarge)
assert.equal(loginLimit.status, 413)
assert.deepEqual(loginLimit.value, { error: 'Слишком большой запрос.' })
assert.equal((await request('/api/tickets/claim', 'POST', tooLarge)).status, 413)
const encoder = new TextEncoder()
const streamed = new ReadableStream({
  start(controller) {
    controller.enqueue(encoder.encode('{"note":"'))
    controller.enqueue(encoder.encode('x'.repeat(2200)))
    controller.enqueue(encoder.encode('y'.repeat(2200)))
    controller.enqueue(encoder.encode('"}'))
    controller.close()
  },
})
const streamedResponse = await fetch(base + '/api/tickets/claim', {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: streamed, duplex: 'half',
})
assert.equal(streamedResponse.status, 413)
assert.deepEqual(await streamedResponse.json(), { error: 'Слишком большой запрос.' })

const login = await request('/api/login', 'POST', { password: 'test-password-12345' })
assert.equal(login.status, 200)
const cookie = login.cookie.split(';')[0]
const admin = await request('/api/admin/state', 'GET', undefined, cookie)
assert.equal(admin.status, 200)
assert.equal((await request('/api/admin/venue?venue=patriot')).status, 401)
assert.equal((await request('/api/admin/venue?venue=patriot', 'GET', undefined, cookie)).value.venue.id, 'patriot')
const workspace = admin.value.workspace
const repeatedVenue = structuredClone(workspace)
repeatedVenue.venues.push({ ...repeatedVenue.venues[0], name: 'Копия площадки' })
const duplicateWorkspace = await request('/api/admin/workspace', 'PUT', {
  workspace: repeatedVenue, revision: admin.value.revision,
}, cookie)
assert.equal(duplicateWorkspace.status, 400)
assert.equal(duplicateWorkspace.value.error, 'Идентификаторы площадок должны быть уникальными.')
const duplicatePreview = await request('/api/admin/import?preview=1', 'POST', {
  format: 'kruzheva-backup-v1', workspace: repeatedVenue, bookings: {}, blocks: {},
}, cookie)
assert.equal(duplicatePreview.status, 400)
assert.equal(duplicatePreview.value.error, duplicateWorkspace.value.error)
const afterDuplicate = await request('/api/admin/state', 'GET', undefined, cookie)
assert.equal(afterDuplicate.value.revision, admin.value.revision)
assert.deepEqual(afterDuplicate.value.workspace, workspace)
const event = workspace.events[0]
event.title = 'Проверочный концерт'
event.date = '2027-05-17'
event.description = 'Тест описания '.repeat(400)
event.published = { id: event.id, title: event.title, date: event.date, time: event.time, description: event.description, venue: workspace.venues[0], theme: {}, contacts: {} }
workspace.activeEventId = event.id
workspace.venues.push({ id: 'draft-hall', name: 'Черновик площадки', sections: [] })
workspace.events.push({ id: 'draft-event', title: 'Черновик события', venueId: 'draft-hall', published: null })
assert.equal((await request('/api/admin/workspace', 'PUT', { workspace, revision: admin.value.revision }, cookie)).status, 200)
const publicAfter = await request('/api/public')
assert.deepEqual(publicAfter.value.workspace.events.map((item) => item.id), [event.id])
assert.deepEqual(publicAfter.value.workspace.venues.map((item) => item.id), [workspace.venues[0].id])
assert.equal((await request('/api/admin/venue?venue=draft-hall', 'GET', undefined, cookie)).value.venue.id, 'draft-hall')
const venue = workspace.venues[0]
const layout = JSON.stringify([venue.id, venue.sections.map((section) => [section.key, section.name, section.rowLayout || [section.rows, section.width, section.aisle]])])
const place1 = { id: 'P-1-1', section: 'Партер', row: 1, number: 1 }
const place2 = { id: 'P-1-2', section: 'Партер', row: 1, number: 2 }
const booking = { eventId: event.id, layout, consent: true, consentVersion: '1.0', ticket: { id: 'A1B2C3D4E5F60708', guest: 'Иванова Анна Сергеевна', lastName: 'Иванова', firstName: 'Анна', middleName: 'Сергеевна', phone: '+7 900 123-45-67', email: 'anna@example.ru', places: [place1] } }
assert.equal((await request('/api/bookings', 'POST', { ...booking, consent: false })).status, 400)
assert.equal((await request('/api/bookings', 'POST', { ...booking, ticket: { ...booking.ticket, email: '' } })).status, 400)
assert.equal((await request('/api/bookings', 'POST', { ...booking, ticket: { ...booking.ticket, id: 'A'.repeat(1000) } })).status, 400)
assert.equal((await request('/api/bookings', 'POST', booking)).status, 503)
const holdRequest = { eventId: event.id, layout, seats: [place1.id] }
const competingHolds = await Promise.all([
  request('/api/holds', 'POST', holdRequest),
  request('/api/holds', 'POST', holdRequest),
])
const held = competingHolds.find(entry => entry.value.result === 'held')?.value
assert.ok(held)
assert.deepEqual(competingHolds.find(entry => entry.value.result === 'taken')?.value.conflicts, [place1.id])
const seatsWhileHeld = (await request('/api/public/seats?event=' + event.id)).value
assert.equal(seatsWhileHeld.blocks[0].id, place1.id)
assert.equal(seatsWhileHeld.blocks[0].held, true)
assert.equal('token' in seatsWhileHeld.blocks[0], false)
assert.equal((await request('/api/holds', 'PATCH', { token: held.token })).value.result, 'held')
assert.equal((await request('/api/admin/blocks', 'POST', { eventId: event.id, layout, places: [place1] }, cookie)).value.result, 'taken')
await request('/api/holds', 'DELETE', { token: held.token })
assert.equal((await request('/api/holds', 'PATCH', { token: held.token })).value.result, 'expired')
const replacement = (await request('/api/holds', 'POST', holdRequest)).value
assert.equal(replacement.result, 'held')
const manualBooking = { ...booking, consent: undefined }
const created = await request('/api/bookings', 'POST', { ...manualBooking, ticket: { ...booking.ticket, holdToken: replacement.token } }, cookie)
assert.equal(created.value.result, 'saved')
assert.equal((await request('/api/holds', 'PATCH', { token: replacement.token })).value.result, 'expired')
assert.equal(created.value.emailSent, false)
assert.equal((await request('/api/bookings', 'POST', { ...manualBooking, ticket: { ...booking.ticket, id: 'A1B2C3D4E5F60709' } }, cookie)).value.result, 'taken')
assert.equal((await request('/api/admin/blocks', 'POST', { eventId: event.id, layout, places: [place2], reason: 'Площадка' }, cookie)).value.result, 'saved')
assert.equal((await request('/api/bookings', 'POST', { ...manualBooking, ticket: { ...booking.ticket, id: 'A1B2C3D4E5F6070A', places: [place2] } }, cookie)).value.result, 'blocked')
assert.equal((await request('/api/tickets/email', 'POST', { email: 'anna@example.ru' })).status, 410)
assert.equal((await request('/api/tickets/claim', 'POST', { token: 'x'.repeat(43) })).status, 404)
const final = await request('/api/admin/state', 'GET', undefined, cookie)
assert.equal(final.value.reservations[event.id][0].guest, 'Иванова Анна Сергеевна')
assert.equal(final.value.reservations[event.id][0].phone, '+7 900 123-45-67')
assert.equal(final.value.reservations[event.id][0].email, 'anna@example.ru')
assert.equal(final.value.blocks[event.id][0].id, place2.id)
const publicSeats = await request('/api/public/seats?event=' + encodeURIComponent(event.id))
assert.equal(publicSeats.value.reservations[0].places[0].id, place1.id)
assert.equal('guest' in publicSeats.value.reservations[0], false)
assert.equal('phone' in publicSeats.value.reservations[0], false)
const backup = { format: 'kruzheva-backup-v1', workspace, bookings: final.value.reservations, blocks: final.value.blocks }
const previewPath = '/api/admin/import?preview=1'
const refusedImport = await request(previewPath, 'POST', backup, cookie)
assert.equal(refusedImport.status, 409)
assert.equal(refusedImport.value.code, 'HALL_IMPORT_CONFLICT')
assert.equal((await request('/api/admin/state', 'GET', undefined, cookie)).value.reservations[event.id].length, 1)
assert.equal((await request('/api/admin/bookings', 'DELETE', { eventId: event.id, reservationId: booking.ticket.id }, cookie)).status, 200)
const beforePreview = (await request('/api/admin/state', 'GET', undefined, cookie)).value
const preview = await request(previewPath, 'POST', backup, cookie)
assert.equal(preview.status, 200)
assert.deepEqual(preview.value.before, { events: workspace.events.length, venues: workspace.venues.length, bookings: 0, seats: 0, blocks: 1 })
assert.deepEqual(preview.value.after, { events: workspace.events.length, venues: workspace.venues.length, bookings: 1, seats: 1, blocks: 1 })
assert.doesNotMatch(JSON.stringify(preview.value), /anna|Иванова|Сергеевна/i)
assert.deepEqual((await request('/api/admin/state', 'GET', undefined, cookie)).value, beforePreview)
assert.equal((await request(previewPath, 'POST', { ...backup, bookings: undefined }, cookie)).status, 400)
const repeated = { ...backup, blocks: { [event.id]: [final.value.blocks[event.id][0], final.value.blocks[event.id][0]] } }
assert.equal((await request(previewPath, 'POST', repeated, cookie)).status, 400)
const apply = (value, token) => request('/api/admin/import', 'POST', { ...value, previewToken: token }, cookie)
assert.equal((await apply(backup)).value.code, 'IMPORT_PREVIEW_REQUIRED')
const changed = structuredClone(backup)
changed.workspace.events[0].title += ' (изменённый файл)'
assert.equal((await apply(changed, preview.value.token)).value.code, 'IMPORT_PREVIEW_REQUIRED')
const blockedChange = await request('/api/admin/blocks', 'DELETE', { eventId: event.id, ids: [place2.id] }, cookie)
assert.equal(blockedChange.status, 200)
assert.equal((await apply(backup, preview.value.token)).value.code, 'IMPORT_PREVIEW_REQUIRED')
assert.equal((await request('/api/admin/state', 'GET', undefined, cookie)).value.revision, beforePreview.revision)
const fresh = await request(previewPath, 'POST', backup, cookie)
assert.equal(fresh.status, 200)
assert.equal(fresh.value.before.blocks, 0)
const duringPreview = (await request('/api/holds', 'POST', holdRequest)).value
assert.equal(duringPreview.result, 'held')
assert.equal((await apply(backup, fresh.value.token)).value.code, 'HALL_IMPORT_CONFLICT')
await request('/api/holds', 'DELETE', { token: duringPreview.token })
assert.equal((await apply(backup, fresh.value.token)).status, 200)
assert.equal((await request('/api/admin/state', 'GET', undefined, cookie)).value.reservations[event.id].length, 1)
assert.equal((await request('/api/tickets/claim', 'POST', { token: 'y'.repeat(43) })).status, 404)
assert.equal((await request('/api/logout', 'POST', undefined, cookie)).status, 200)
assert.equal((await request('/api/admin/state', 'GET', undefined, cookie)).status, 401)
console.log('API integration check passed')
