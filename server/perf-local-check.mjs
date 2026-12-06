import { once } from 'node:events'
import { Server } from 'node:net'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'

Object.assign(process.env, {
  PORT: '0', DB_PATH: ':memory:', SITE_ORIGIN: 'http://127.0.0.1',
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
const origin = 'http://127.0.0.1:' + server.address().port
const sections = ['A','B','C','D'].map(key => ({ key, name: key, rows: 15, width: 20 }))
const venue = { id: 'fixture-hall', name: 'Тестовый зал', sections }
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
const phase = async (label, path, clients) => {
  const latencies = []
  let bytes
  let errors = 0
  delay.reset()
  delay.enable()
  await Promise.all(Array.from({ length: clients }, async (_, i) => {
    await sleep(i * 5)
    const start = performance.now()
    try {
      const response = await fetch(origin + path, { signal: AbortSignal.timeout(3500) })
      const body = await response.text()
      const data = JSON.parse(body)
      const correct = path.includes('/seats')
        ? data.blocks?.length === 240
        : path.includes('occupancy=hall')
          ? data.workspace?.events?.length === 4 && Object.keys(data.blocks).length === 1 && data.blocks['fixture-0']?.length === 240
          : data.workspace?.events?.length === 4 && Object.keys(data.blocks).length === 4
      if (!response.ok || !correct) throw Error('Incorrect response')
      bytes = Buffer.byteLength(body)
      latencies.push(performance.now() - start)
    } catch { errors++ }
  }))
  delay.disable()
  latencies.sort((a,b) => a-b)
  console.log(JSON.stringify({ label, clients, errors, bytes,
    p50: +latencies[Math.ceil(latencies.length*.5)-1]?.toFixed(1), p95: +latencies[Math.ceil(latencies.length*.95)-1]?.toFixed(1),
    eventLoopMaxMs: +(delay.max/1e6).toFixed(1) }))
  if (errors) process.exitCode = 1
}
try {
  for (let i=0;i<5;i++) await (await fetch(origin + '/api/public')).text()
  await phase('initial snapshot', '/api/public', 50)
  await phase('hall snapshot', '/api/public?occupancy=hall&event=fixture-0', 50)
  await phase('seat refresh', '/api/public/seats?event=fixture-0', 50)
} finally {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  database.close()
}
