import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { localJsonRequest } from './local-http-fixture.mjs'

const origin = 'http://127.0.0.1:' + (process.env.RECOVERY_TEST_PORT || '39877')
Object.assign(process.env, {
  PORT: new URL(origin).port,
  SITE_ORIGIN: origin,
  ADMIN_PASSWORD: 'recovery-test-password',
  DB_PATH: ':memory:',
})
const realNow = Date.now
let offset = 0
Date.now = () => realNow() + offset
const advance = milliseconds => { offset += milliseconds }
const mail = globalThis.recoveryTestMail = { codes: [], failed: false }
const stub = 'data:text/javascript,' + encodeURIComponent(`
  const mail = globalThis.recoveryTestMail
  export const mailEnabled = true
  export async function sendEmailVerificationCode(email, code) {
    if (mail.failed) throw new Error('test delivery failure')
    mail.codes.push({ email, code })
  }
  export async function sendTicketMail() { throw new Error('unexpected ticket delivery') }
  export async function sendOrganizerLinkMail() {}
  export async function sendCancellationMail() {}
  export async function sendSupportMail() {}
  export async function sendSupportConfirmation() {}
`)
registerHooks({
  resolve(specifier, context, next) {
    return specifier === './mailer.mjs' ? { url: stub, shortCircuit: true } : next(specifier, context)
  },
})
const { server, database } = await import('./index.mjs')
if (!server.listening) await once(server, 'listening')

const recovery = '/api/tickets/recovery'
const email = name => name + '@example.test'
function request(method, body, ip = '127.0.0.2', url = recovery) {
  return localJsonRequest(origin + url, {
    method, localAddress: ip,
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body,
  })
}
const start = (address, ip) => request('POST', { eventId: 'concert', email: address }, ip)
const confirm = (id, code) => request('PATCH', { requestId: id, code })
const lastCode = address => mail.codes.findLast(item => item.email === address)?.code
const wrongCode = code => code === '000000' ? '000001' : '000000'

try {
  const published = id => ({ id, title: 'Проверочный концерт' })
  database.prepare('UPDATE workspace SET value=?').run(JSON.stringify({
    events: ['concert', 'other'].map(id => ({ id, published: published(id) })),
    venues: [],
  }))
  const insert = database.prepare('INSERT INTO reservations VALUES (?, ?, ?)')
  const reserve = (id, event, address, places, emailVerified = true) => insert.run(id, event, JSON.stringify({
    id, guest: 'Синтетический Зритель', email: address, emailVerified, places, seatOrdinals: { 'P-1-2': 2 },
  }))
  const retained = [{ id: 'P-1-2' }]
  reserve('remaining', 'concert', email('with'), retained)
  reserve('second', 'concert', email('with'), [{ id: 'P-2-2' }])
  reserve('cancelled-all', 'concert', email('cancelled'), [])
  reserve('other-event', 'other', email('different-event'), retained)
  reserve('another-person', 'concert', email('other-person'), retained)
  reserve('unverified', 'concert', email('with'), retained, false)
  const scenarios = [
    ['with', ['remaining', 'second']],
    ['empty', []],
    ['cancelled', []],
    ['different-event', []],
  ]
  for (const [name, ids] of scenarios) {
    const address = email(name)
    const { status, body } = await start(address)
    assert.equal(status, 200)
    assert.match(body.requestId, /^[A-Za-z0-9_-]{43}$/)
    assert.deepEqual({ ...body, requestId: 'opaque' }, { ok: true, requestId: 'opaque', retryAfter: 60 })
    const code = lastCode(address)
    assert.match(code, /^\d{6}$/)
    if (name === 'with') assert.equal((await confirm(body.requestId, wrongCode(code))).status, 400)
    const responses = await Promise.all([confirm(body.requestId, code), confirm(body.requestId, code)])
    assert.deepEqual(responses.map(result => result.status).sort(), [200, 410])
    const bookings = responses.find(result => result.status === 200).body.bookings
    assert.deepEqual(bookings.map(booking => booking.id).sort(), ids)
    if (ids.length) assert.deepEqual(bookings.find(item => item.id === 'remaining').places, retained)
  }

  advance(1800001)
  const many = email('many')
  const ids = Array.from({ length: 43 }, (_, i) => 'booking-' + String(i).padStart(2, '0'))
  for (const [i, id] of ids.entries()) reserve(id, 'concert', many, [{ id: 'TEST-' + i }])
  reserve('all-cancelled-many', 'concert', many, [])
  reserve('unverified-many', 'concert', many, retained, false)
  reserve('other-event-many', 'other', many, retained)
  const complete = await start(many)
  assert.equal(complete.status, 200)
  const allBookings = await confirm(complete.body.requestId, lastCode(many))
  assert.equal(allBookings.status, 200)
  assert.deepEqual(allBookings.body.bookings.map(booking => booking.id), ids)
  assert.equal(allBookings.body.bookings[0].email, undefined)
  advance(1800001)
  const address = email('pending')
  reserve('remove-before-confirm', 'concert', address, retained)
  const pending = await start(address)
  database.prepare('DELETE FROM reservations WHERE id=?').run('remove-before-confirm')
  assert.deepEqual((await confirm(pending.body.requestId, lastCode(address))).body.bookings, [])
  for (let n = 0; n < 4; n++) assert.equal((await start(email('ip-fill-' + n))).status, 200)
  const expiry = await start(email('expire'))
  assert.equal((await start(email('over-ip-limit'))).status, 429)
  advance(600001)
  assert.equal((await confirm(expiry.body.requestId, lastCode(email('expire')))).status, 410)

  advance(1800001)
  const repeat = email('repeat')
  const parallel = await Promise.all([start(repeat), start(repeat.toUpperCase())])
  assert.deepEqual(parallel.map(result => result.status).sort(), [200, 429])
  assert.equal(mail.codes.filter(item => item.email === repeat).length, 1)
  const requestId = parallel.find(result => result.status === 200).body.requestId
  assert.equal((await request('POST', { requestId })).status, 429)
  const original = lastCode(repeat)
  advance(60001)
  mail.failed = true
  const failure = await request('POST', { requestId })
  assert.equal(failure.status, 503)
  assert.deepEqual(Object.keys(failure.body), ['error'])
  advance(60001)
  mail.failed = false
  const resent = await request('POST', { requestId })
  assert.equal(resent.status, 200)
  assert.notEqual(lastCode(repeat), original)
  assert.equal((await confirm(requestId, original)).status, 400)
  for (let attempt = 0; attempt < 4; attempt++) {
    assert.equal((await confirm(requestId, wrongCode(lastCode(repeat)))).status, 400)
  }
  assert.equal((await confirm(requestId, lastCode(repeat))).status, 429)
  advance(60001)
  assert.equal((await request('POST', { requestId })).status, 429)
  assert.equal((await start(repeat, '127.0.0.3')).status, 429)

  mail.failed = true
  const failedStart = await start(email('failed-start'))
  assert.equal(failedStart.status, 503)
  assert.deepEqual(Object.keys(failedStart.body), ['error'])
  mail.failed = false
  const beforeLegacy = mail.codes.length
  for (const name of ['with', 'empty']) {
    assert.equal((await request('POST', { email: email(name) }, undefined, '/api/tickets/email')).status, 410)
  }
  assert.equal(mail.codes.length, beforeLegacy)
  assert.equal((await start('not-an-address')).status, 400)
  const globalKey = createHash('sha256').update('recovery-code-global\0all').digest('hex')
  const addLimit = database.prepare('INSERT INTO rate_limits VALUES (?, ?, ?)')
  const used = database.prepare('SELECT count(*) AS count FROM rate_limits WHERE scope=? AND at>?')
    .get('recovery-code-global', Date.now() - 1800000).count
  for (let count = used; count < 300; count++) addLimit.run('recovery-code-global', globalKey, Date.now())
  const beforeGlobalLimit = mail.codes.length
  assert.equal((await start(email('global-limit'), '127.0.0.4')).status, 429)
  assert.equal(mail.codes.length, beforeGlobalLimit)

  async function admin(path, method = 'GET', cookie) {
    return fetch(origin + path, { method,
      headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}),
        ...(path === '/api/login' ? { 'Content-Type': 'application/json' } : {}) },
      ...(path === '/api/login' ? { body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }) } : {}),
    })
  }
  async function login(cookie) {
    const response = await admin('/api/login', 'POST', cookie)
    assert.equal(response.status, 200)
    const header = response.headers.get('set-cookie')
    assert.match(header, /HttpOnly; SameSite=Strict; Path=\/api; Max-Age=43200/)
    return header.split(';')[0]
  }
  const firstSession = await login()
  assert.equal((await admin('/api/admin/state', 'GET', firstSession)).status, 200)
  const replacementSession = await login(firstSession)
  assert.notEqual(firstSession, replacementSession)
  assert.equal((await admin('/api/admin/state', 'GET', firstSession)).status, 401)
  assert.equal((await admin('/api/admin/state', 'GET', replacementSession)).status, 200)
  advance(43200000)
  assert.equal((await admin('/api/admin/state', 'GET', replacementSession)).status, 401)
  const newSession = await login()
  const loggedOut = await admin('/api/logout', 'POST', newSession)
  assert.equal(loggedOut.status, 200)
  assert.match(loggedOut.headers.get('set-cookie'), /Max-Age=0/)
  assert.equal((await admin('/api/admin/state', 'GET', newSession)).status, 401)
  console.log('Recovery privacy, full list and organizer session checks passed')
} finally {
  Date.now = realNow
  server.close()
}
