import assert from 'node:assert/strict'
import { once } from 'node:events'
import { registerHooks } from 'node:module'
import { setTimeout as sleep } from 'node:timers/promises'

const siteOrigin = 'http://localhost'
Object.assign(process.env, { SITE_ORIGIN: siteOrigin, PORT: '0',
  ADMIN_PASSWORD: 'local-mail-policy-test-password', DB_PATH: ':memory:' })
const messages = { support: [], confirmation: [], cancellation: [], codes: [] }
let finishCancellation
const smtp = new Promise(resolve => { finishCancellation = resolve })
globalThis.mailPolicyFixture = { messages, smtp }
const stub = 'data:text/javascript,' + encodeURIComponent(`
  const { messages, smtp } = globalThis.mailPolicyFixture
  export const mailEnabled = true
  export async function sendSupportMail(details) { messages.support.push(details) }
  export async function sendSupportConfirmation(details) { messages.confirmation.push(details) }
  export async function sendOrganizerLinkMail() {}
  export async function sendCancellationMail(email, event, link) {
    messages.cancellation.push({ email, event, link })
    await smtp
  }
  export async function sendEmailVerificationCode(email) { messages.codes.push(email) }
  export async function sendTicketMail() {}
`)
registerHooks({ resolve(specifier, context, next) {
  return specifier === './mailer.mjs' ? { url: stub, shortCircuit: true } : next(specifier, context)
} })
const { database, server } = await import('./index.mjs')
if (!server.listening) await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const email = 'anna+test@example.test'
const eventId = 'mail-policy-event'
const bookId = 'mail-policy-booking'
const venue = { id: 'test-hall', name: 'Тестовый зал', sections: [
  { key: 'P', name: 'Партер', rows: 1, width: 6, aisle: false },
] }
const published = { id: eventId, title: 'Тестовый концерт', date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
  time: '17:00', theme: {}, venue, contacts: {} }
database.prepare('UPDATE workspace SET value=? WHERE id=1').run(JSON.stringify({
  activeEventId: eventId, venues: [venue], events: [{ ...published, venueId: venue.id, published }],
}))
const add = database.prepare('INSERT INTO reservations (id,event_id,value) VALUES (?,?,?)')
const places = [{ id: 'P-1-1', section: 'Партер', row: 1, number: 1 }]
add.run(bookId, eventId, JSON.stringify({ id: bookId, email: email.toUpperCase(), guest: 'Иванова Анна', places, emailVerified: true }))
add.run('not-confirmed', eventId, JSON.stringify({ id: 'not-confirmed', email, guest: 'Иванова Анна', places, emailVerified: false }))
async function post(path, payload) {
  const response = await fetch(origin + path, { method: 'POST',
    headers: { Origin: siteOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(3000) })
  return { status: response.status, body: await response.json(), retry: response.headers.get('retry-after') }
}
async function until(predicate) {
  for (let attempt = 0; attempt < 110; attempt++) {
    if (predicate()) return
    await sleep(50)
  }
  assert.fail('Timed out waiting for the local queue')
}
const support = value => post('/api/support', { name: 'Анна', email: value, message: 'Тест сообщения', consent: true, consentVersion: '1.0' })
const cancel = (bookingId, address) => post('/api/bookings/cancellation-email', { eventId, bookingId, email: address })
const recovery = address => post('/api/tickets/recovery', { eventId, email: address })
const size = () => database.prepare('SELECT count(*) AS n FROM cancellation_mail_jobs').get().n
try {
  assert.equal((await support('two@example.test,other@example.test')).status, 400)
  assert.equal((await cancel(bookId, 'Анна <anna@example.test>')).status, 400)
  assert.equal((await recovery('anna..test@example.test')).status, 400)
  assert.equal(messages.support.length + messages.confirmation.length + messages.cancellation.length + messages.codes.length, 0)
  for (let i = 0; i < 3; i++) {
    const sent = await support('  ' + email.toUpperCase() + '  ')
    assert.equal(sent.status, 200)
    assert.equal(sent.body.confirmationSent, true)
  }
  database.prepare('DELETE FROM rate_limits WHERE scope=?').run('support-ip')
  const throttled = await support(email)
  assert.equal(throttled.status, 429)
  assert.equal(throttled.retry, String(throttled.body.retryAfter))
  assert.deepEqual(messages.support.map(x => x.email), Array(3).fill(email))
  assert.deepEqual(messages.confirmation.map(x => x.email), Array(3).fill(email))

  const queued = await cancel(bookId, email.toUpperCase())
  const missing = await cancel('no-such-booking', 'empty@example.test')
  const mismatch = await cancel(bookId, 'wrong@example.test')
  const unverified = await cancel('not-confirmed', email)
  const missingSameEmail = await cancel('no-such-booking', email)
  for (const result of [queued, missing, mismatch, unverified, missingSameEmail]) {
    assert.deepEqual(result, { status: 200, body: { ok: true }, retry: null })
  }
  const cancellationLimit = await cancel(bookId, email)
  assert.equal(cancellationLimit.status, 429)
  assert.equal(cancellationLimit.retry, String(cancellationLimit.body.retryAfter))
  const stored = database.prepare('SELECT mailbox_hash FROM cancellation_mail_jobs').all()
  assert.ok(stored.every(row => /^[a-f0-9]{64}$/.test(row.mailbox_hash)))
  await until(() => messages.cancellation.length === 1)
  // The endpoint has already acknowledged every request while SMTP is still pending.
  assert.equal(messages.cancellation[0].email, email)
  const { hash } = new URL(messages.cancellation[0].link)
  const token = new URLSearchParams(hash.slice(1)).get('token')
  assert.deepEqual((await post('/api/bookings/manage', { token })).body.places, places)
  finishCancellation()
  await until(() => size() === 0)
  assert.equal(messages.cancellation.length, 1)
  assert.equal((await post('/api/tickets/email', { email })).status, 410)
  assert.equal(messages.codes.length, 0)
  console.log('Single-recipient validation, support quotas and neutral cancellation queue checks passed')
} finally {
  finishCancellation()
  server.close()
}
