import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { registerHooks } from 'node:module'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { Server } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'

const fixtureOrigin = 'http://127.0.0.1'
const fixtureHall = 'fixture-hall'
const fixtureEvent = 'fixture-0'
const sections = ['A','B','C','D'].map(key => ({ key, name: key, rows: 15, width: 20 }))
const layout = JSON.stringify([fixtureHall, sections.map(({ key, name, rows, width }) =>
  [key, name, [rows, width, null]])])

async function serveFixture(channel, diskDirectory) {
  // Replace the module before loading the app, so a real SMTP transport is never created.
  const mailbox = globalThis.perfFixtureMailbox = { codes: new Map(), tickets: [] }
  const inMemoryMailer = 'data:text/javascript,' + encodeURIComponent([
    'const mailbox = globalThis.perfFixtureMailbox',
    'export const mailEnabled = true',
    'export async function sendEmailVerificationCode(email, code) { mailbox.codes.set(email, code) }',
    'export async function sendTicketMail(email, entries) { mailbox.tickets.push({ email, count: entries.length }) }',
    'export async function sendSupportMail() {}',
    'export async function sendSupportConfirmation() {}',
    'export async function sendOrganizerLinkMail() {}',
    'export async function sendCancellationMail() {}',
  ].join('\n'))
  registerHooks({
    resolve(specifier, context, next) {
      return specifier === './mailer.mjs' ? { url: inMemoryMailer, shortCircuit: true } : next(specifier, context)
    },
  })
  Object.assign(process.env, {
    PORT: '0', DB_PATH: diskDirectory ? join(diskDirectory, 'fixture.sqlite') : ':memory:', SITE_ORIGIN: fixtureOrigin,
    SMTP_ENABLED: 'false', ADMIN_PASSWORD: 'local-perf-fixture-only',
  })
  const originalListen = Server.prototype.listen
  let app
  Server.prototype.listen = function(port, host, onListening) {
    if (port !== 0 || host !== '0.0.0.0') throw new Error('Unexpected non-isolated listener')
    return originalListen.call(this, 0, '127.0.0.1', onListening)
  }
  try {
    app = await import('./index.mjs')
  } finally { Server.prototype.listen = originalListen }
  const { server, database } = app
  if (!server.listening) await once(server, 'listening')
  if (server.address().address !== '127.0.0.1') throw Error('Not loopback')
  const venue = { id: fixtureHall, name: 'Тестовый зал', sections }
  const date = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10)
  const events = Array.from({ length: 4 }, (_, i) => {
    const essential = { id: 'fixture-' + i, title: 'Тест', date, time: '19:00', theme: {} }
    return { ...essential, venueId: venue.id, published: { ...essential, venue } }
  })
  database.prepare('UPDATE workspace SET value=?, revision=1 WHERE id=1').run(JSON.stringify({
    activeEventId: 'fixture-0', events, venues: [venue],
  }))
  const insert = database.prepare('INSERT INTO blocks(event_id, seat_id, value) VALUES (?,?,?)')
  for (const event of events) for (const { key } of sections) for (let row = 1; row <= 15; row++) {
    for (let number = 1; number <= 4; number++) {
      const id = key + '-' + row + '-' + number
      insert.run(event.id, id, JSON.stringify({ id, section: key, row, number }))
    }
  }
  const delay = monitorEventLoopDelay({ resolution: 10 })
  let started
  let cpu
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    database.close()
    channel.close()
  }
  channel.onClose(stop)
  channel.onMessage(command => {
    if (command === 'stop') {
      return stop()
    } else if (command?.codeFor) {
      channel.send({ code: mailbox.codes.get(command.codeFor) })
    } else if (command?.verifyBooking) {
      const row = database.prepare('SELECT value FROM reservations WHERE id=? AND event_id=?')
        .get(command.verifyBooking, fixtureEvent)
      const links = database.prepare('SELECT count(*) AS count FROM ticket_links WHERE reservation_id=?')
        .get(command.verifyBooking)
      const count = database.prepare('SELECT count(*) AS count FROM reservations WHERE event_id=?').get(fixtureEvent)
      const ticketMail = mailbox.tickets.filter(item => item.email === command.email)
      channel.send({
        bookings: count.count, sameReservation: Boolean(row),
        seats: row ? JSON.parse(row.value).places.map(place => place.id) : [],
        links: links.count, ticketMail,
      })
    } else if (command === 'start') {
      delay.reset()
      delay.enable()
      cpu = process.cpuUsage()
      started = performance.now()
      channel.send({ started: true })
    } else if (command === 'finish') {
      const elapsedMs = performance.now() - started
      const usage = process.cpuUsage(cpu)
      delay.disable()
      channel.send({
        serverCpuPct: round((usage.user + usage.system) / elapsedMs / 10),
        loopP95Ms: round(delay.percentile(95) / 1e6),
        loopMaxMs: round(delay.max / 1e6),
      })
    }
  })
  channel.send({ port: server.address().port })
}

const paths = ['/api/public?occupancy=hall&event=fixture-0', '/api/public/seats?event=fixture-0']
const round = value => Math.round(value * 10) / 10
const percentile = (samples, p) => {
  const values = [...samples].sort((a, b) => a - b)
  return values.length ? round(values[Math.ceil(values.length * p) - 1]) : null
}
const durationSeconds = 15
const maxInFlight = 24

async function requestFixture(origin, kind) {
  const start = performance.now()
  const response = await fetch(origin + paths[kind], {
    redirect: 'error', signal: AbortSignal.timeout(3500),
  })
  const body = await response.text()
  const data = JSON.parse(body)
  const correct = kind === 0
    ? data.workspace?.events?.length === 4 && Object.keys(data.blocks).length === 1 && data.blocks['fixture-0']?.filter(seat => Number(seat.number) <= 4).length === 240
    : data.blocks?.filter(seat => Number(seat.number) <= 4).length === 240
  if (!response.ok || !correct) throw Error('Incorrect fixture response')
  return { latency: performance.now() - start, bytes: Buffer.byteLength(body) }
}

async function checkCheckout(origin, exchange, stage) {
  const post = async (path, data) => {
    const response = await fetch(origin + path, {
      method: 'POST', headers: { Origin: fixtureOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify(data), redirect: 'error', signal: AbortSignal.timeout(3500),
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  const id = randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('hex')
  const email = 'stage-' + stage + '@example.test'
  const seats = [5, 6, 7, 8].map(n => 'A-' + stage + '-' + n)
  const ticket = {
    id, emailVerificationToken: token, email, firstName: 'Тестовый', lastName: 'Зритель',
    middleName: '', phone: '+70000000001', places: seats.map(id => ({ id })),
  }
  const pending = await post('/api/bookings', { eventId: fixtureEvent, layout, ticket, consent: true, consentVersion: '1.0' })
  assert.equal(pending.result, 'pending')
  const { code } = await exchange({ codeFor: email })
  assert.match(code, /^\d{6}$/)
  const confirm = () => post('/api/bookings/checkout', { id, token, code, action: 'confirm' })
  for (const result of await Promise.all([confirm(), confirm()])) {
    assert.equal(result.result, 'saved')
    assert.deepEqual(result.ticket.places.map(place => place.id), seats)
  }
  const checked = await exchange({ verifyBooking: id, email })
  assert.deepEqual(checked, {
    bookings: stage, sameReservation: true, seats, links: 4, ticketMail: [{ email, count: 4 }],
  })
}

async function checkCompetingSeatHolds(origin, stage) {
  const seat = 'B-' + stage + '-5'
  const request = async (method, body) => {
    const response = await fetch(origin + '/api/holds', {
      method, headers: { Origin: fixtureOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(3500),
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  const input = { eventId: fixtureEvent, layout, seats: [seat] }
  const outcomes = await Promise.all([request('POST', input), request('POST', input)])
  assert.deepEqual(outcomes.map(outcome => outcome.result).sort(), ['held', 'taken'])
  assert.deepEqual(outcomes.find(outcome => outcome.result === 'taken').conflicts, [seat])
  const winner = outcomes.find(outcome => outcome.result === 'held')
  assert.equal((await request('DELETE', { token: winner.token })).ok, true)
  const reused = await request('POST', input)
  assert.equal(reused.result, 'held')
  assert.equal((await request('DELETE', { token: reused.token })).ok, true)
}

async function runBenchmark({ directory, run = runStages, watchdogMs = 75000 } = {}) {
  const child = fork(new URL(import.meta.url), directory ? ['--cohort-worker'] : [], {
    execArgv: [], ...(directory ? { env: { ...process.env, PERF_CONTROL_DIR: directory } } : {}),
  })
  const finished = once(child, 'exit')
  const watchdog = setTimeout(() => child.kill('SIGKILL'), watchdogMs)
  const receive = async command => {
    const message = once(child, 'message')
    if (command) child.send(command)
    return Promise.race([
      message.then(([value]) => value),
      finished.then(([code]) => { throw Error('Fixture exited early: ' + code) }),
    ])
  }
  try {
    await run(receive)
  } finally {
    if (child.connected) child.send('stop')
    const [code] = await finished
    clearTimeout(watchdog)
    if (code !== 0) process.exitCode = 1
  }
}

async function runCohorts(profile = 'quick') {
  const { withLocalProxy, cohortTimings } = await import('./perf-cohort-fixture.mjs')
  for (const mode of profile !== 'quick' ? ['staggered'] : ['together', 'staggered']) {
    const directory = await mkdtemp(join(tmpdir(), 'kruzheva-cohort-'))
    try {
      await runBenchmark({ directory, watchdogMs: profile !== 'quick' ? 330000 : 75000, run: async receive => {
        const { port } = await receive()
        await withLocalProxy(port, directory, async origin => {
          for (let i=0; i<10; i++) await requestFixture(origin, i % 2)
          await receive('start')
          const stats = await cohortTimings(mode, kind => requestFixture(origin, kind), async index => {
            await checkCheckout(origin, receive, index)
            if (profile !== 'quick') await checkCompetingSeatHolds(origin, index)
          }, profile)
          const health = await receive('finish')
          const [hall, seats] = stats.report.map(samples => ({
            ok: samples.length,
            responseP95Ms: percentile(samples.map(s => s.latencyMs), .95),
            scheduledP95Ms: percentile(samples.map(s => s.fromScheduledMs), .95),
          }))
          const { report, ...summary } = stats
          console.log(JSON.stringify({ ...summary, hall, seats, ...health }))
          if (stats.errors || !stats.checkoutResult.ok || hall.ok + seats.ok !== stats.planned)
            process.exitCode = 1
        })
      } })
    } finally { await rm(directory, { recursive: true, force: true }) }
  }
}

async function runStages(receive) {
  const { port } = await receive()
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid fixture port')
  const origin = fixtureOrigin + ':' + port
  for (let i = 0; i < 10; i++) await requestFixture(origin, i % 2)
  let stage = 0
  for (const rate of [10, 30, 60]) {
    await receive('start')
    const pending = new Set()
    const results = [[], []]
    const scheduleLag = []
    const start = performance.now()
    const planned = rate * durationSeconds
    let errors = 0
    let skipped = 0
    stage++
    const checkout = sleep(durationSeconds * 500).then(() => checkCheckout(origin, receive, stage))
      .then(() => null, error => error)
    for (let i = 0; i < planned; i++) {
      const due = start + i * 1000 / rate
      const wait = due - performance.now()
      if (wait >= 1) await sleep(wait)
      const lag = performance.now() - due
      scheduleLag.push(Math.max(0, lag))
      // Do not turn a delayed load generator into a burst.
      if (pending.size >= maxInFlight || lag >= 1000 / rate) {
        skipped++
        continue
      }
      const kind = i % 5 === 0 ? 0 : 1
      const request = requestFixture(origin, kind)
        .then(result => results[kind].push(result), () => errors++)
        .finally(() => pending.delete(request))
      pending.add(request)
    }
    await Promise.all(pending)
    await sleep(Math.max(0, start + durationSeconds * 1000 - performance.now()))
    const checkoutError = await checkout
    const health = await receive('finish')
    const [hall, seats] = results.map(samples => ({
      ok: samples.length,
      p50Ms: percentile(samples.map(s => s.latency), .5),
      p95Ms: percentile(samples.map(s => s.latency), .95),
      minBytes: samples.length ? Math.min(...samples.map(s => s.bytes)) : null,
      maxBytes: samples.length ? Math.max(...samples.map(s => s.bytes)) : null,
    }))
    console.log(JSON.stringify({
      targetPerSecond: rate, durationSeconds, planned, errors, skipped,
      completedPerSecond: round((hall.ok + seats.ok) * 1000 / (performance.now() - start)),
      generatorLagP95Ms: percentile(scheduleLag, .95), checkout: checkoutError ? 'failed' : 'ok',
      hall, seats, ...health,
    }))
    if (errors || skipped || checkoutError) process.exitCode = 1
    if (checkoutError) console.error(checkoutError.message)
  }
}

async function controlLocation() {
  const given = process.env.PERF_CONTROL_DIR
  if (!given || !isAbsolute(given)) throw Error('PERF_CONTROL_DIR must be an absolute private fixture directory')
  const directory = await realpath(given)
  const metadata = await stat(directory)
  if (!metadata.isDirectory() || (metadata.mode & 0o077) !== 0) throw Error('Expected a mode 0700 fixture directory')
  return directory
}

// Only stage control and synthetic mailbox checks use these files. HTTP
// requests are still sent to the dedicated loopback listener, never to a user-supplied host.
function fileMessages(directory, prefix) {
  let index = 0
  const next = () => join(directory, prefix + '-' + index++ + '.json')
  return {
    async send(value) {
      const file = next()
      const staged = file + '.part'
      await writeFile(staged, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
      await rename(staged, file)
    },
    async receive() {
      const file = next()
      const deadline = performance.now() + 25000
      do {
        try { return JSON.parse(await readFile(file, 'utf8')) }
        catch (error) {
          if (error.code !== 'ENOENT') throw error
          await sleep(20)
        }
      } while (performance.now() < deadline)
      throw Error('Fixture control timed out: ' + prefix)
    },
  }
}

async function serveSplitFixture() {
  const directory = await controlLocation()
  await writeFile(join(directory, 'server.lock'), '', { flag: 'wx', mode: 0o600 })
  const commands = fileMessages(directory, 'command')
  const replies = fileMessages(directory, 'reply')
  let handler
  let stop
  let written = Promise.resolve()
  const send = value => { written = written.then(() => replies.send(value)) }
  try {
    await serveFixture({
      send,
      onClose: callback => { stop = callback },
      onMessage: callback => { handler = callback },
      close: () => {},
    })
    await written
    for (;;) {
      const command = await commands.receive()
      await handler(command)
      await written
      if (command === 'stop') break
    }
  } finally { await stop?.() }
}

async function runSplitBenchmark() {
  const directory = await controlLocation()
  await writeFile(join(directory, 'client.lock'), '', { flag: 'wx', mode: 0o600 })
  const commands = fileMessages(directory, 'command')
  const replies = fileMessages(directory, 'reply')
  try {
    await runStages(async command => {
      if (command) await commands.send(command)
      return replies.receive()
    })
  } finally { await commands.send('stop') }
}

const mode = process.argv[2]
if (process.send && (!mode || mode === '--cohort-worker')) await serveFixture({
  send: value => process.send(value),
  onClose: callback => process.once('disconnect', callback),
  onMessage: callback => process.on('message', callback),
  close: () => { if (process.connected) process.disconnect() },
}, mode === '--cohort-worker' ? await controlLocation() : undefined)
else if (mode === '--fixture-server') await serveSplitFixture()
else if (mode === '--fixture-client') await runSplitBenchmark()
else if (mode === '--cohorts') await runCohorts()
else if (mode === '--soak') await runCohorts('soak')
else if (mode === '--soak-200') await runCohorts('soak-200')
else if (!mode) await runBenchmark()
else throw Error('Use no options or an isolated fixture mode')
