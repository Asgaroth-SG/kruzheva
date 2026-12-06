import { once } from 'node:events'
import { Server } from 'node:net'

const listen = Server.prototype.listen
// The fixture must not publish the tested application outside loopback.
Server.prototype.listen = function (port, host, ...args) {
  return listen.call(this, port, host === '0.0.0.0' ? '127.0.0.1' : host, ...args)
}
const { server, database } = await import('../../index.mjs')
if (!server.listening) await once(server, 'listening')
if (process.env.RESTORE_TEST_SEED === 'yes') {
  const title = 'Проверочный концерт восстановления'
  const id = 'restore-test'
  const venue = { id: 'restore-hall', name: 'Проверочный зал', address: '', sections: [
    { key: 'P', name: 'Партер', rows: 1, width: 4, aisle: false },
  ] }
  const published = { id, title, venue, date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    time: '17:00', theme: {}, contacts: {} }
  database.prepare('UPDATE workspace SET value=? WHERE id=1').run(JSON.stringify({
    activeEventId: id, venues: [venue], events: [{ ...published, venueId: venue.id, published }],
  }))
}
process.send({ port: server.address().port })
