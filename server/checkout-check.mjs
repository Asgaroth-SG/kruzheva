import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { registerHooks } from 'node:module'
import { Server } from 'node:net'
import { getEventStatus } from '../dist/assets/event-status.js'
import { invitationQrPayload, seatInvitations } from '../dist/assets/seat-invitation.js'

const siteOrigin = 'http://127.0.0.1'
Object.assign(process.env, {
  PORT: '0',
  SITE_ORIGIN: siteOrigin,
  ADMIN_PASSWORD: 'checkout-test-password',
  DB_PATH: ':memory:',
  EVENT_TIME_ZONE: 'Europe/Ulyanovsk',
})
let offset = 0
const now = Date.now
Date.now = () => now() + offset
const mail = globalThis.checkoutTestMail = { codes: [], tickets: [], cancellations: [] }
const stub = 'data:text/javascript,' + encodeURIComponent([
  'const mail = globalThis.checkoutTestMail',
  'export const mailEnabled = true',
  'export async function sendEmailVerificationCode(email, code, options) { if (mail.failCode) throw Error("test"); mail.codes.push({email, code, options}) }',
  'export async function sendTicketMail(email, entries) { mail.tickets.push({email, entries}); if (mail.failTickets) throw Error("test") }',
  'export async function sendOrganizerLinkMail() {}',
  'export async function sendCancellationMail(email, event, link) { mail.cancellations.push({email, event, link}) }',
  'export async function sendSupportMail() {}',
  'export async function sendSupportConfirmation() {}',
].join('\n'))
registerHooks({
  resolve(specifier, context, next) {
    return specifier === './mailer.mjs' ? { url: stub, shortCircuit: true } : next(specifier, context)
  },
})
const listen = Server.prototype.listen
let fixture
Server.prototype.listen = function(port, host, listening) {
  assert.equal(port, 0)
  assert.equal(host, '0.0.0.0')
  return listen.call(this, 0, '127.0.0.1', listening)
}
try {
  fixture = await import('./index.mjs')
} finally {
  Server.prototype.listen = listen
}
const { database, server } = fixture
if (!server.listening) await once(server, 'listening')
const address = server.address()
assert.equal(address.address, '127.0.0.1')
const origin = siteOrigin + ':' + address.port

let cookie
async function request(path, method, data, admin = false) {
  const response = await fetch(origin + path, {
    method,
    headers: {
      Origin: siteOrigin,
      ...(data && { 'Content-Type': 'application/json' }),
      ...(admin && { Cookie: cookie }),
    },
    body: data && JSON.stringify(data),
  })
  return { status: response.status, cookie: response.headers.get('set-cookie'), body: await response.json() }
}

const login = await request('/api/login', 'POST', { password: process.env.ADMIN_PASSWORD })
cookie = login.cookie.split(';')[0]
const { body: { workspace, revision } } = await request('/api/admin/state', 'GET', null, true)
const event = workspace.events[0]
const venue = workspace.venues[0]
event.title = 'Проверочный концерт'
event.date = '2027-05-17'
event.published = { id: event.id, title: event.title, date: event.date, time: event.time, venue, theme: {}, contacts: {} }
assert.equal((await request('/api/admin/workspace', 'PUT', { workspace, revision }, true)).status, 200)
const layout = JSON.stringify([venue.id, venue.sections.map(section =>
  [section.key, section.name, section.rowLayout || [section.rows, section.width, section.aisle]])])

function booking(ids, email) {
  return {
    eventId: event.id, layout, consent: true, consentVersion: '1.0',
    ticket: { id: randomBytes(8).toString('hex'), emailVerificationToken: randomBytes(32).toString('hex'),
      lastName: 'Иванова', firstName: 'Анна', middleName: '', phone: '+7 900 123-45-67', email,
      places: ids.map(id => ({ id })) },
  }
}
const start = data => request('/api/bookings', 'POST', data).then(result => result.body)
const action = (data, name, extra = {}) => request('/api/bookings/checkout', 'POST', {
  id: data.ticket.id, token: data.ticket.emailVerificationToken, action: name, ...extra,
}).then(result => result.body)
async function cancellationTokenFor(email) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const message = mail.cancellations.findLast(entry => entry.email === email)
    if (message) return new URLSearchParams(new URL(message.link).hash.slice(1)).get('token')
    await sleep(50)
  }
  assert.fail('Timed out waiting for the synthetic cancellation email')
}
const codeFor = data => mail.codes.findLast(entry => entry.email === data.ticket.email).code
const seats = () => request('/api/public/seats?event=' + event.id, 'GET').then(result => result.body)
async function recoverBookings(email) {
  const started = await request('/api/tickets/recovery', 'POST', { eventId: event.id, email })
  assert.equal(started.status, 200)
  const code = mail.codes.findLast(entry => entry.email === email).code
  const confirmed = await request('/api/tickets/recovery', 'PATCH', { requestId: started.body.requestId, code })
  assert.equal(confirmed.status, 200)
  return confirmed.body.bookings
}
const places = ['P-1-1', 'P-2-2', 'P-3-3', 'P-4-4']
const overLimit = booking([...places, 'P-1-2'], 'too-many@example.test')
assert.equal((await request('/api/bookings', 'POST', overLimit)).status, 400)
assert.equal(mail.codes.length, 0)
const first = booking(places, 'first@example.test')
const second = booking([places[0], 'P-1-2'], 'second@example.test')

const initial = await Promise.all([start(first), start(second)])
assert.deepEqual(initial.map(result => result.result).sort(), ['pending', 'taken'], JSON.stringify(initial))
const winner = initial[0].result === 'pending' ? first : second
assert.deepEqual(initial.find(result => result.result === 'taken').conflicts, [places[0]])
assert.deepEqual((await seats()).blocks.map(seat => seat.id).sort(), winner.ticket.places.map(place => place.id).sort())
assert.equal((await seats()).reservations.length, 0)
assert.equal(database.prepare('SELECT count(*) AS count FROM ticket_links').get().count, 0)
assert.equal(mail.tickets.length, 0)
assert.equal(mail.codes.length, 1)
assert.equal((await start(winner)).result, 'pending')
assert.equal(mail.codes.length, 1)
let current = first
if (winner !== first) {
  assert.equal((await action(winner, 'abandon')).result, 'expired')
  current = booking(places, first.ticket.email)
  assert.equal((await start(current)).result, 'pending')
}
assert.equal(mail.codes.at(-1).options?.purpose, 'checkout')
const original = codeFor(current)
const initialTime = (await action(current, 'status')).remainingMs
const wrong = original === '000000' ? '000001' : '000000'
assert.match((await action(current, 'confirm', { code: wrong })).error, /Код не подошёл/)
assert.equal((await action(current, 'resend')).codeSent, true)
assert.equal(codeFor(current), original)
offset += initialTime - 30_000
const resent = await action(current, 'resend')
assert.equal(resent.result, 'pending')
assert.equal(resent.codeSent, true)
assert.equal(mail.codes.at(-1).options?.purpose, 'checkout')
assert.ok(resent.remainingMs > 0 && resent.remainingMs <= 30_000)
assert.notEqual(codeFor(current), original)
assert.match((await action(current, 'confirm', { code: original })).error, /Код не подошёл/)
const confirmations = await Promise.all([
  action(current, 'confirm', { code: codeFor(current) }),
  action(current, 'confirm', { code: codeFor(current) }),
])
assert.ok(confirmations.every(result => result.result === 'saved'))
assert.deepEqual(confirmations[0].ticket.places.map(place => place.id), places)
assert.equal(mail.tickets.length, 1)
assert.equal((await seats()).reservations.length, 1)
assert.equal(database.prepare('SELECT count(*) AS count FROM ticket_links').get().count, 4)

assert.equal((await recoverBookings(current.ticket.email))[0].places.length, 4)
assert.equal((await request('/api/bookings/cancellation-email', 'POST', {
  eventId: event.id, bookingId: current.ticket.id, email: current.ticket.email,
})).status, 200)
const manageToken = await cancellationTokenFor(current.ticket.email)
const cancelled = await request('/api/bookings/manage', 'DELETE', { token: manageToken, seats: [places[0]] })
assert.equal(cancelled.body.places.length, 3)
assert.deepEqual(cancelled.body.cancelled.map(place => place.id), [places[0]])
const issued = mail.tickets[0].entries
const remaining = issued.find(entry => entry.record.places[0].id === places[1])
const removed = issued.find(entry => entry.record.places[0].id === places[0])
assert.ok(remaining && removed)
assert.equal((await request('/api/tickets/claim', 'POST', { token: removed.token })).status, 404)
const claim = await request('/api/tickets/claim', 'POST', { token: remaining.token })
assert.equal(claim.status, 200)
assert.equal(claim.body.ticket.id, remaining.record.id)
const originalQr = invitationQrPayload(remaining.record, event.id)
const resumed = await action(current, 'status')
assert.equal(invitationQrPayload(seatInvitations(resumed.ticket)[0], event.id), originalQr)
offset += 65_000
const [recovered] = await recoverBookings(current.ticket.email)
const recoveredSeats = seatInvitations(recovered)
assert.deepEqual(recoveredSeats.map(ticket => ticket.places[0].id), places.slice(1))
assert.equal(invitationQrPayload(recoveredSeats[0], event.id), originalQr)

const failing = booking([places[0]], 'failing@example.test')
mail.failCode = true
assert.match((await start(failing)).error, /Не удалось отправить код/)
const beforeRetry = (await action(failing, 'status')).remainingMs
mail.failCode = false
offset += 5000
const retried = await action(failing, 'resend')
assert.equal(retried.codeSent, true)
assert.ok(retried.remainingMs <= beforeRetry - 4500)
const staleCode = codeFor(failing)
offset += 600001
assert.equal((await seats()).blocks.length, 0)
const successor = booking([places[0]], 'successor@example.test')
assert.equal((await start(successor)).result, 'pending')
assert.equal((await action(failing, 'confirm', { code: staleCode })).result, 'expired')
mail.failTickets = true
const despiteMail = await action(successor, 'confirm', { code: codeFor(successor) })
assert.equal(despiteMail.result, 'saved')
assert.equal(despiteMail.emailSent, false)
assert.equal((await action(successor, 'status')).ticket.places[0].id, places[0])

offset += 600001
mail.failTickets = false
const protectedSeat = { id: 'P-1-2', section: 'Партер', row: 1, number: 2 }
const legacySeat = { id: 'P-1-3', section: 'Партер', row: 1, number: 3 }
const legacyId = 'legacy-invitation-1'
database.prepare('INSERT INTO reservations (id,event_id,value) VALUES (?,?,?)').run(legacyId, event.id, JSON.stringify({
  id: legacyId, guest: 'Иванова Анна', email: 'legacy@example.test', places: [legacySeat],
}))
assert.equal((await request('/api/admin/blocks', 'POST', {
  eventId: event.id, layout, places: [protectedSeat], reason: 'Площадка',
}, true)).body.result, 'saved')
const locked = await start(booking([protectedSeat.id, legacySeat.id, 'P-1-4'], 'locked@example.test'))
assert.deepEqual(locked.conflicts, [protectedSeat.id, legacySeat.id])
assert.ok(!(await seats()).blocks.some(seat => seat.id === 'P-1-4'))
assert.equal((await recoverBookings('legacy@example.test'))[0].id, legacyId)
assert.equal((await request('/api/bookings/cancellation-email', 'POST', {
  eventId: event.id, bookingId: legacyId, email: 'legacy@example.test',
})).status, 200)
const legacyToken = await cancellationTokenFor('legacy@example.test')
assert.deepEqual((await request('/api/bookings/manage', 'DELETE', {
  token: legacyToken, seats: [legacySeat.id],
})).body.cancelled.map(place => place.id), [legacySeat.id])

const attempts = booking(['P-1-4'], 'attempts@example.test')
assert.equal((await start(attempts)).codeSent, true)
const validCode = codeFor(attempts)
const badCode = validCode === '000000' ? '000001' : '000000'
for (let i = 0; i < 5; i++) assert.match((await action(attempts, 'confirm', { code: badCode })).error, /Код не подошёл/)
assert.match((await action(attempts, 'confirm', { code: validCode })).error, /Слишком много попыток/)
assert.ok(!(await seats()).reservations.some(record => record.id === attempts.ticket.id))

const concertStart = Date.parse('2027-05-17T17:00:00+04:00')
offset = concertStart - 30_000 - now()
const lastBooking = booking(['P-1-5'], 'last@example.test')
assert.equal((await start(lastBooking)).result, 'pending')
assert.equal((await action(lastBooking, 'confirm', { code: codeFor(lastBooking) })).result, 'saved')
const lastTicketToken = mail.tickets.at(-1).entries[0].token
const pendingAtStart = booking(['P-1-6'], 'pending-at-start@example.test')
const beforeStart = await start(pendingAtStart)
assert.equal(beforeStart.result, 'pending')
assert.ok(beforeStart.remainingMs > 0 && beforeStart.remainingMs <= 30_000)
assert.ok((await request('/api/public', 'GET')).body.workspace.events[0].published.bookingClosesInMs > 0)
const codesSentBeforeStart = mail.codes.length
offset = concertStart - now()
assert.equal((await action(pendingAtStart, 'confirm', { code: codeFor(pendingAtStart) })).result, 'closed')
assert.equal((await action(pendingAtStart, 'resend')).result, 'closed')
assert.equal((await start(booking(['P-1-7'], 'after-start@example.test'))).result, 'closed')
assert.equal((await request('/api/holds', 'POST', { eventId: event.id, layout, seats: ['P-1-7'] })).body.result, 'closed')
assert.equal(mail.codes.length, codesSentBeforeStart)
assert.ok(!(await seats()).blocks.some(seat => seat.id === 'P-1-6'))
assert.ok((await request('/api/public', 'GET')).body.workspace.events[0].published.bookingClosesInMs <= 0)
assert.equal((await request('/api/tickets/claim', 'POST', { token: lastTicketToken })).body.ticket.bookingId, lastBooking.ticket.id)
assert.equal((await start(lastBooking)).result, 'saved')

async function updateSchedule(fields, expectedStatus = 200) {
  const renewedLogin = await request('/api/login', 'POST', { password: process.env.ADMIN_PASSWORD })
  cookie = renewedLogin.cookie.split(';')[0]
  const { body: { workspace, revision } } = await request('/api/admin/state', 'GET', null, true)
  const current = workspace.events.find(item => item.id === event.id)
  Object.assign(current, fields)
  Object.assign(current.published, fields)
  const result = await request('/api/admin/workspace', 'PUT', { workspace, revision }, true)
  assert.equal(result.status, expectedStatus)
}

const publicTiming = async () => (await request('/api/public', 'GET')).body.workspace.events[0].published.timing
const getPublicStatus = async () => {
  const timing = await publicTiming()
  return getEventStatus(timing, timing.evaluatedAt)
}
assert.equal(await getPublicStatus(), 'booking-closed') // Existing event, with no end saved.
await updateSchedule({ endDate: '2027-05-17' }, 400)
await updateSchedule({ endDate: '2027-05-17', endTime: '16:59' }, 400)
await updateSchedule({ endDate: '2027-05-17', endTime: '19:30', bookingClosed: true })
offset = concertStart - 120_000 - now()
assert.equal(await getPublicStatus(), 'booking-closed')
assert.equal((await start(booking(['P-1-7'], 'closed-early@example.test'))).result, 'closed')
await updateSchedule({ bookingClosed: false })
assert.equal(await getPublicStatus(), 'planned')
offset = concertStart - now()
assert.equal(await getPublicStatus(), 'booking-closed')
const concertEnd = Date.parse('2027-05-17T19:30:00+04:00')
assert.equal((await publicTiming()).endsAt, concertEnd)
offset = concertEnd - now()
assert.equal(await getPublicStatus(), 'finished')
assert.equal((await start(booking(['P-1-7'], 'finished@example.test'))).result, 'closed')
const manual = booking(['P-1-7'], 'manual@example.test')
delete manual.consent
assert.equal((await request('/api/bookings', 'POST', manual, true)).body.result, 'closed')
assert.equal((await request('/api/tickets/claim', 'POST', { token: lastTicketToken })).body.ticket.bookingId, lastBooking.ticket.id)
assert.equal((await recoverBookings(lastBooking.ticket.email))[0].id, lastBooking.ticket.id)
const latest = mail.tickets.at(-1).entries[0]
assert.equal((await request('/api/bookings/manage', 'POST', { token: latest.manageToken })).body.event.timing.endsAt, concertEnd)
assert.equal((await request('/api/bookings/manage', 'DELETE', { token: latest.manageToken, seats: ['P-1-5'] })).body.cancelled[0].id, 'P-1-5')

await updateSchedule({ endTime: '20:00' })
assert.equal(await getPublicStatus(), 'booking-closed')
await updateSchedule({ date: '2027-05-18', endDate: '2027-05-18' })
assert.equal(await getPublicStatus(), 'planned')
const { body: { workspace: savedWorkspace } } = await request('/api/admin/state', 'GET', null, true)
assert.equal(savedWorkspace.events[0].published.endTime, '20:00')
console.log('Checkout integration checks passed')
process.exit(0)
