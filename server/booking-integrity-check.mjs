import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerHooks } from 'node:module'

const mail = globalThis.integrityMail = { codes: new Map(), entries: [] }
const stub = 'data:text/javascript,' + encodeURIComponent(`
  const mail = globalThis.integrityMail;
  export const mailEnabled = true;
  export async function sendEmailVerificationCode(email, code) { mail.codes.set(email, code); }
  export async function sendTicketMail(email, entries) { mail.entries.push(...entries); if (mail.deliveryGate) await mail.deliveryGate(); }
  export async function sendSupportMail() {}
  export async function sendSupportConfirmation() {}
  export async function sendOrganizerLinkMail() {}
  export async function sendCancellationMail() {}
`)
registerHooks({
  resolve(specifier, context, next) {
    return specifier === './mailer.mjs' ? { url: stub, shortCircuit: true } : next(specifier, context)
  },
})

if (process.argv[2] === 'instance') {
  const { server } = await import('./index.mjs')
  if (!server.listening) await once(server, 'listening')
  process.send('ready')
} else {
  const directory = await mkdtemp(join(tmpdir(), 'kruzheva-book-01-'))
  const ports = [Number(process.env.BOOK_TEST_PORT || 39887), Number(process.env.BOOK_TEST_PORT || 39887) + 1]
  const [origin, alternate] = ports.map(port => 'http://127.0.0.1:' + port)
  const password = 'synthetic-book-integrity-password'
  Object.assign(process.env, { SITE_ORIGIN: origin, PORT: String(ports[0]), DB_PATH: join(directory, 'fixture.sqlite'), ADMIN_PASSWORD: password })
  let server, worker, database
  try {
    ;({ server, database } = await import('./index.mjs'))
    if (!server.listening) await once(server, 'listening')
    worker = fork(fileURLToPath(import.meta.url), ['instance'], { env: { ...process.env, PORT: String(ports[1]) } })
    assert.equal((await once(worker, 'message'))[0], 'ready')

    async function request(path, method = 'GET', body, cookie, host = origin) {
      const response = await fetch(host + path, {
        method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      })
      return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0], body: await response.json() }
    }
    const admin = (await request('/api/login', 'POST', { password })).cookie
    const otherAdmin = (await request('/api/login', 'POST', { password }, undefined, alternate)).cookie
    assert.ok(admin && otherAdmin)
    const getState = async () => (await request('/api/admin/state', 'GET', undefined, admin)).body
    const stateRow = () => database.prepare('SELECT revision, value FROM workspace WHERE id=1').get()
    const reservations = () => database.prepare('SELECT * FROM reservations ORDER BY id').all()
    const holds = () => database.prepare('SELECT * FROM seat_holds ORDER BY event_id, seat_id').all()
    const ticketLinks = () => database.prepare('SELECT * FROM ticket_links ORDER BY token_hash').all()
    const snapshot = () => ({ state: stateRow(), reservations: reservations(), holds: holds(), links: ticketLinks() })
    const venue = {
      id: 'hall', name: 'Тестовый зал', address: 'Тестовый адрес',
      sections: [
        { key: 'P', name: 'Партер', rowLayout: [{ label: '1', groups: [3, 3] }, { label: '2', groups: [4] }] },
        { key: 'B', name: 'Балкон', rows: 1, width: 4, aisle: false },
      ],
    }
    const eventId = 'performance'
    const secondId = 'second'
    const event = id => ({ id, title: 'Тестовый концерт', date: '2099-05-17', time: '17:00', venueId: venue.id,
      published: { id, title: 'Тестовый концерт', date: '2099-05-17', time: '17:00', venue: structuredClone(venue) } })
    const put = (workspace, revision, cookie = admin, host = origin) => request('/api/admin/workspace', 'PUT', { workspace, revision }, cookie, host)
    const first = await getState()
    assert.equal((await put({ events: [event(eventId), event(secondId)], venues: [venue] }, first.revision)).status, 200)
    const key = hall => JSON.stringify([hall.id, hall.sections.map(section => [section.key, section.name, section.rowLayout || [section.rows, section.width, section.aisle]])])
    const hallFrom = (state, id = eventId) => state.workspace.events.find(item => item.id === id).published.venue
    const book = (seat, layout, id = eventId, email = 'viewer@example.test') => ({
      eventId: id, layout, consent: true, consentVersion: '1.0',
      ticket: {
        id: randomBytes(8).toString('hex'), emailVerificationToken: randomBytes(32).toString('hex'),
        lastName: 'Тестов', firstName: 'Зритель', middleName: '', phone: '+70000000001', email,
        places: [{ id: seat }],
      },
    })
    const hold = (id, layout, seat) => request('/api/holds', 'POST', { eventId: id, layout, seats: [seat] })
    const start = data => request('/api/bookings', 'POST', data)
    const confirm = data => request('/api/bookings/checkout', 'POST', {
      id: data.ticket.id, token: data.ticket.emailVerificationToken, action: 'confirm', code: mail.codes.get(data.ticket.email),
    })
    const manual = (data, cookie = admin, host = origin) => request('/api/bookings', 'POST',
      { ...data, consent: false }, cookie, host)
    const primary = book('P-1-4', key(venue))
    assert.equal((await start(primary)).body.result, 'pending')
    assert.equal((await confirm(primary)).body.result, 'saved')
    const entry = mail.entries.at(-1)
    const other = book('B-1-1', key(venue), secondId, 'second@example.test')
    assert.equal((await manual(other)).body.result, 'saved')

    const edits = [
      hall => { hall.sections[0].rowLayout[0].groups = [3] },
      hall => { hall.sections[0].rowLayout.shift() },
      hall => { hall.sections.shift() },
      hall => { hall.sections[0].key = 'L' },
      hall => { hall.sections[0].rowLayout[0].label = '10' },
      hall => { hall.sections[0].rowLayout[0].groups = [2, 4] },
      hall => { hall.sections[0].name = 'Другой сектор' },
      hall => { hall.sections.reverse() },
      hall => { hall.sections[0].rowLayout.reverse() },
      hall => { hall.id = 'different-hall' },
    ]
    for (const edit of edits) {
      const before = snapshot()
      const current = await getState()
      edit(hallFrom(current))
      const failure = await put(current.workspace, current.revision)
      assert.equal(failure.status, 409)
      assert.equal(failure.body.code, 'HALL_LAYOUT_CONFLICT')
      assert.deepEqual(failure.body.conflicts[0], { reason: 'booked', sector: 'Партер', row: '1', number: '4' })
      assert.doesNotMatch(JSON.stringify(failure.body), /viewer@example|70000000001|Тестов|emailVerificationToken/)
      assert.deepEqual(snapshot(), before)
    }
    for (const mode of ['unpublish', 'delete']) {
      const current = await getState()
      if (mode === 'unpublish') current.workspace.events[0].published = null
      else current.workspace.events.shift()
      const before = snapshot()
      assert.equal((await put(current.workspace, current.revision)).status, 409)
      assert.deepEqual(snapshot(), before)
    }
    {
      const current = await getState()
      assert.equal((await put(current.workspace, current.revision, '')).status, 401)
      assert.equal((await put(current.workspace, current.revision - 1)).status, 409)
      hallFrom(current).sections[0].rowLayout[1].label = '1'
      assert.equal((await put(current.workspace, current.revision)).status, 400)
      const corrupt = await getState()
      corrupt.workspace.events.push(corrupt.workspace.events[0])
      assert.equal((await put(corrupt.workspace, corrupt.revision)).status, 400)
      const before = snapshot()
      assert.equal((await request('/api/admin/import', 'POST', { workspace: current.workspace, bookings: {}, blocks: {} }, admin)).body.code, 'HALL_IMPORT_CONFLICT')
      assert.deepEqual(snapshot(), before)
    }

    // Draft edits do not change either event's public snapshot.
    const draft = await getState()
    draft.workspace.venues[0].sections[0].rowLayout[0].groups = [1]
    assert.equal((await put(draft.workspace, draft.revision)).status, 200)
    assert.deepEqual(hallFrom(await getState()), venue)
    assert.deepEqual(hallFrom(await getState(), secondId), venue)

    // Start a checkout, allow a compatible publication and retain its original OTP and same seats.
    const pending = book('P-2-2', key(venue), eventId, 'pending@example.test')
    assert.equal((await start(pending)).body.result, 'pending')
    for (const incompatible of [
      hall => { hall.sections[0].rowLayout[1].groups = [1] },
      hall => { hall.sections[0].rowLayout[1].groups = [1, 3] },
    ]) {
      const pendingEdit = await getState()
      incompatible(hallFrom(pendingEdit))
      const beforePending = snapshot()
      const heldConflict = await put(pendingEdit.workspace, pendingEdit.revision, otherAdmin, alternate)
      assert.equal(heldConflict.status, 409)
      assert.equal(heldConflict.body.conflicts[0].reason, 'held')
      assert.deepEqual(snapshot(), beforePending)
    }

    const compatible = await getState()
    const modified = hallFrom(compatible)
    modified.sections[0].rowLayout[0].groups[1] = 4
    modified.sections[0].rowLayout[1].groups[0] = 3
    modified.sections.push({ key: 'C', name: 'Ложа', rows: 1, width: 2 })
    modified.sections.push({ key: 'D', name: 'Галерея', rows: 1, width: 4 })
    modified.background = 'decorative'
    const beforeCompatible = snapshot()
    assert.equal((await put(compatible.workspace, compatible.revision, otherAdmin, alternate)).status, 200)
    assert.deepEqual(reservations(), beforeCompatible.reservations)
    assert.deepEqual(ticketLinks(), beforeCompatible.links)
    assert.deepEqual(holds(), beforeCompatible.holds)
    assert.equal((await confirm(pending)).body.result, 'saved')
    assert.deepEqual(hallFrom(await getState(), secondId), venue)
    assert.equal((await request('/api/tickets/claim', 'POST', { token: entry.token })).status, 200)

    // Hold expiry and explicit release both permit an otherwise compatible publication.
    const oldKey = key(modified)
    const expired = await hold(eventId, oldKey, 'B-1-4')
    const cancelled = await hold(eventId, oldKey, 'B-1-3')
    assert.equal(expired.body.result, 'held')
    assert.equal(cancelled.body.result, 'held')
    database.prepare('UPDATE seat_holds SET expires_at=? WHERE token=?').run(Date.now(), expired.body.token)
    assert.equal((await request('/api/holds', 'DELETE', { token: cancelled.body.token })).status, 200)
    const trim = await getState()
    hallFrom(trim).sections[1].width = 2
    assert.equal((await put(trim.workspace, trim.revision)).status, 200)
    assert.equal((await manual(book('B-1-4', oldKey))).body.result, 'layout')
    assert.equal((await start(book('B-1-4', oldKey))).body.result, 'layout')

    // Separate server processes share SQLite. A real overlapping confirm is paused only in SMTP, after commit.
    const race = await getState()
    const raceVenue = hallFrom(race)
    const candidate = book('C-1-2', key(raceVenue), eventId, 'race@example.test')
    assert.equal((await start(candidate)).body.result, 'pending')
    raceVenue.sections.find(section => section.key === 'C').width = 1
    let delivered, entered
    const enteredDelivery = new Promise(resolve => { entered = resolve })
    const waitingDelivery = new Promise(resolve => { delivered = resolve })
    mail.deliveryGate = () => { entered(); return waitingDelivery }
    const confirmation = confirm(candidate)
    try {
      await enteredDelivery
      assert.equal((await put(race.workspace, race.revision, otherAdmin, alternate)).status, 409)
      assert.ok(reservations().some(row => row.id === candidate.ticket.id))
    } finally { delivered(); mail.deliveryGate = undefined }
    assert.equal((await confirmation).body.result, 'saved')

    for (const operation of ['hold', 'manual']) {
      const state = await getState()
      const raceHall = hallFrom(state)
      const oldLayout = key(raceHall)
      const sector = raceHall.sections.find(section => section.key === 'D')
      const width = sector.width
      sector.width = width - 1
      const seatId = 'D-1-' + width
      const record = book(seatId, oldLayout)
      const [published, requested] = await Promise.all([
        put(state.workspace, state.revision, otherAdmin, alternate),
        operation === 'hold' ? hold(eventId, oldLayout, seatId) : manual(record),
      ])
      assert.equal(requested.status, 200)
      assert.ok((published.status === 200 && requested.body.result === 'layout') ||
        (published.status === 409 && ['held', 'saved'].includes(requested.body.result)))
      const hasHold = holds().some(row => row.event_id === eventId && row.seat_id === seatId)
      const hasBooking = reservations().some(row => row.id === record.ticket.id)
      assert.equal(hasHold, requested.body.result === 'held')
      assert.equal(hasBooking, requested.body.result === 'saved')
      assert.equal(hallFrom(await getState()).sections.find(section => section.key === 'D').width,
        published.status === 200 ? width - 1 : width)
      if (hasHold) await request('/api/holds', 'DELETE', { token: requested.body.token })
      if (hasBooking) await request('/api/admin/bookings', 'DELETE', { eventId, reservationId: record.ticket.id }, admin)
    }

    const rollback = await getState()
    const working = book('D-1-1', key(hallFrom(rollback)), eventId, 'rollback@example.test')
    assert.equal((await start(working)).body.result, 'pending')
    const checkoutRow = () => database.prepare('SELECT layout FROM pending_invitations WHERE id=?').get(working.ticket.id)
    const previousCheckout = checkoutRow()
    hallFrom(rollback).sections[0].rowLayout[0].groups[1]++
    const beforeRollback = snapshot()
    database.exec("CREATE TRIGGER fixture_fail BEFORE UPDATE ON workspace BEGIN SELECT RAISE(ABORT, 'fixture'); END")
    assert.equal((await put(rollback.workspace, rollback.revision, otherAdmin, alternate)).status, 500)
    database.exec('DROP TRIGGER fixture_fail')
    assert.deepEqual(snapshot(), beforeRollback)
    assert.deepEqual(checkoutRow(), previousCheckout)
    database.exec('BEGIN IMMEDIATE')
    try {
      assert.equal((await put(rollback.workspace, rollback.revision, otherAdmin, alternate)).status, 503)
    } finally { database.exec('ROLLBACK') }
    assert.deepEqual(snapshot(), beforeRollback)

    const recovery = await request('/api/tickets/recovery', 'POST', { eventId, email: primary.ticket.email })
    assert.equal(recovery.status, 200)
    const restored = await request('/api/tickets/recovery', 'PATCH', { requestId: recovery.body.requestId, code: mail.codes.get(primary.ticket.email) })
    assert.equal(restored.body.bookings[0].id, primary.ticket.id)
    assert.equal((await request('/api/bookings/manage', 'DELETE', { token: entry.manageToken, seats: ['P-1-4'] })).status, 200)
    assert.ok(!reservations().some(row => row.id === primary.ticket.id))
    assert.ok(reservations().some(row => row.id === other.ticket.id))
    console.log('Booking integrity checks passed')
  } finally {
    if (worker && worker.exitCode === null) {
      const stopped = once(worker, 'exit')
      worker.kill()
      await stopped
    }
    if (server?.listening) await new Promise(resolve => server.close(resolve))
    database?.close()
    await rm(directory, { recursive: true, force: true })
  }
}
