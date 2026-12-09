import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const eventId = 'checkout-mail-test'
const venue = { id: 'test-hall', name: 'Тестовый зал', sections: [
  { key: 'P', name: 'Партер', rows: 1, width: 6, aisle: false },
] }
const published = { id: eventId, title: 'Тестовый концерт', date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
  time: '17:00', venue, theme: {}, contacts: {} }
const layout = JSON.stringify([venue.id, [['P', 'Партер', [1, 6, false]]]])

if (process.argv[2] === '--fixture') {
  const offset = Number(process.env.TEST_CLOCK_OFFSET)
  const now = Date.now
  Date.now = () => now() + offset
  const pause = () => new Promise(() => {})
  globalThis.testTransport = {
    code: async (email, code) => {
      process.send({ type: 'code', email, code })
      if (process.env.TEST_PAUSE_CODE === 'yes') await pause()
    },
    ticket: async (email, entries, options) => {
      process.send({ type: 'ticket', email, entries, messageId: options?.messageId })
      if (process.env.TEST_TICKET_RESULT === 'pause') await pause()
      if (process.env.TEST_TICKET_RESULT === 'fail') throw Error('Synthetic SMTP failure')
    },
  }
  const stub = 'data:text/javascript,' + encodeURIComponent(`
    export const mailEnabled = true
    export const sendEmailVerificationCode = globalThis.testTransport.code
    export const sendTicketMail = (email, entries, recovery, options) => globalThis.testTransport.ticket(email, entries, options)
    export async function sendSupportMail() {}
    export async function sendSupportConfirmation() {}
    export async function sendOrganizerLinkMail() {}
    export async function sendCancellationMail() {}
  `)
  registerHooks({ resolve(specifier, context, next) {
    return specifier === './mailer.mjs' ? { url: stub, shortCircuit: true } : next(specifier, context)
  } })
  const { database, server } = await import('./index.mjs')
  if (!server.listening) await once(server, 'listening')
  database.prepare('UPDATE workspace SET value=? WHERE revision=0').run(JSON.stringify({
    activeEventId: eventId, venues: [venue], events: [{ ...published, venueId: venue.id, published }],
  }))
  process.send({ type: 'ready', port: server.address().port })
} else {
  const root = await mkdtemp(join(tmpdir(), 'kruzheva-mail-restart-'))
  const databasePath = join(root, 'test.sqlite')
  const siteOrigin = 'http://localhost'
  let child
  let origin
  let db
  const history = []
  async function until(fn, description) {
    for (let attempt = 0; attempt < 160; attempt++) {
      const result = await fn()
      if (result) return result
      await sleep(50)
    }
    assert.fail('Timed out: ' + description)
  }

  async function launch(offset = 0, ticketResult = 'success', pauseCode = false) {
    const rounds = []
    child = fork(fileURLToPath(import.meta.url), ['--fixture'], {
      env: { ...process.env, PORT: '0', SITE_ORIGIN: siteOrigin, ADMIN_PASSWORD: 'local-restart-test-password',
        DB_PATH: databasePath, TEST_CLOCK_OFFSET: String(offset), TEST_TICKET_RESULT: ticketResult,
        TEST_PAUSE_CODE: pauseCode ? 'yes' : 'no' },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    })
    child.on('message', data => { rounds.push(data); history.push(data) })
    origin = 'http://127.0.0.1:' + (await until(() => rounds.find(x => x.type === 'ready'), 'ready')).port
  }

  async function kill() {
    if (!child) return
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill('SIGKILL')
      await exited
    }
    child = undefined
  }

  async function post(path, payload) {
    const response = await fetch(origin + path, { method: 'POST',
      headers: { Origin: siteOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(10_000) })
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  function fixture(seat) {
    const id = randomBytes(8).toString('hex')
    const email = id + '@example.test'
    const token = randomBytes(32).toString('hex')
    return { eventId, layout, consent: true, consentVersion: '1.0', ticket: { id, email, emailVerificationToken: token,
      lastName: 'Иванова', firstName: 'Анна', middleName: '', phone: '+7 900 123-45-67', places: [{ id: seat }] } }
  }
  const start = record => post('/api/bookings', record)
  const action = (record, type, extra = {}) => post('/api/bookings/checkout', {
    id: record.ticket.id, token: record.ticket.emailVerificationToken, action: type, ...extra,
  })
  const messages = (type, record) => history.filter(x => x.type === type && x.email === record.ticket.email)
  const next = (type, record, n = 1) => until(() => messages(type, record)[n - 1], type + ' #' + n)
  const job = record => db.prepare('SELECT * FROM checkout_mail_jobs WHERE reservation_id=?').get(record.ticket.id)

  try {
    const first = fixture('P-1-1')
    await launch(0, 'pause', true)
    db = new DatabaseSync(databasePath)
    const startInterrupted = start(first).catch(error => error)
    const original = await next('code', first)
    await kill() // SMTP received the code, but the application did not record acceptance.
    assert.ok(await startInterrupted instanceof Error)

    await launch(0, 'pause')
    const status = await action(first, 'status')
    assert.equal(status.codeSent, true)
    assert.equal(status.codeMailAccepted, false)
    const confirmInterrupted = action(first, 'confirm', { code: original.code }).catch(error => error)
    const attempt1 = await next('ticket', first)
    assert.equal(job(first).attempts, 1)
    assert.equal((await action(first, 'confirm', { code: original.code })).mailDelivery, 'pending')
    await kill() // Mail was handed to SMTP before its result or the HTTP response was saved.
    assert.ok(await confirmInterrupted instanceof Error)

    await launch(95_000)
    assert.equal((await action(first, 'status')).result, 'saved')
    const attempt2 = await next('ticket', first, 2)
    assert.match(attempt2.messageId, /^<checkout-[a-f0-9-]+@localhost>$/)
    assert.equal(attempt2.messageId, attempt1.messageId)
    await until(async () => (await action(first, 'status')).mailDelivery === 'accepted', 'SMTP acceptance recorded')
    assert.equal(job(first), undefined)
    assert.equal(db.prepare('SELECT count(*) AS n FROM reservations WHERE id=?').get(first.ticket.id).n, 1)
    assert.equal((await post('/api/tickets/claim', { token: attempt1.entries[0].token })).ticket.bookingId, first.ticket.id)
    assert.equal((await post('/api/tickets/claim', { token: attempt2.entries[0].token })).ticket.bookingId, first.ticket.id)

    await kill()
    await launch(95_000, 'fail')
    const second = fixture('P-1-2')
    const abandoned = fixture('P-1-3')
    for (const record of [second, abandoned]) {
      await start(record)
      const { code } = await next('code', record)
      assert.equal((await action(record, 'confirm', { code })).mailDelivery, 'pending')
    }
    const token = (await next('ticket', abandoned)).entries[0].manageToken
    const response = await fetch(origin + '/api/bookings/manage', {
      method: 'DELETE', headers: { Origin: siteOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, seats: ['P-1-3'] }),
    })
    assert.equal(response.status, 200)
    assert.equal(job(abandoned), undefined)
    await kill()
    await launch(115_000, 'fail')
    await next('ticket', second, 2)
    await until(() => job(second)?.attempts === 2 && !job(second)?.lease_until, 'second failure persisted')
    await kill()
    await launch(185_000, 'fail')
    await next('ticket', second, 3)
    const failed = await until(async () => {
      const state = await action(second, 'status')
      return state.mailDelivery === 'failed' && state
    }, 'final failure displayed')
    assert.equal(failed.emailSent, false)
    assert.equal(failed.ticket.places[0].id, 'P-1-2')
    assert.equal(job(second), undefined)
    assert.equal(messages('ticket', abandoned).length, 1)
    assert.equal(messages('ticket', first).length, 2)
    assert.equal(messages('ticket', second).length, 3)
    console.log('Checkout mail restart, bounded retry, cancellation and SMTP status checks passed')
  } finally {
    await kill()
    db?.close()
    await rm(root, { force: true, recursive: true })
  }
}
