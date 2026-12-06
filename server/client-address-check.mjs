import assert from 'node:assert/strict'
import { clientAddressResolver } from './client-address.mjs'

let now = 0
let records = [{ address: '127.0.0.1' }]
let unavailable = false
let queries = 0
const resolve = clientAddressResolver('caddy-fixture', {
  clock: () => now,
  lookup: async (name, options) => {
    assert.equal(name, 'caddy-fixture')
    assert.deepEqual(options, { all: true })
    queries++
    if (unavailable) throw Error('Fixture DNS unavailable')
    return records
  },
})
const proxied = { socket: { remoteAddress: '::ffff:127.0.0.1' }, headers: { 'x-forwarded-for': '127.0.0.2' } }
const direct = { socket: { remoteAddress: '::ffff:127.0.0.3' }, headers: {} }
assert.equal(resolve.requestIp(direct), '127.0.0.3')
assert.equal(resolve.requestIp(proxied), '127.0.0.1')
await Promise.all([resolve.refresh(), resolve.refresh()])
assert.equal(queries, 1)
assert.equal(resolve.requestIp(proxied), '127.0.0.2')
now += 15000
assert.equal(resolve.requestIp(proxied), '127.0.0.1')
records.push({ address: '127.0.0.4' })
await resolve.refresh()
assert.equal(resolve.requestIp(proxied), '127.0.0.1')
records = [{ address: '127.0.0.1' }]
await resolve.refresh()
assert.equal(resolve.requestIp(proxied), '127.0.0.2')
unavailable = true
await resolve.refresh()
assert.equal(resolve.requestIp(proxied), '127.0.0.1')
assert.equal(resolve.requestIp(direct), '127.0.0.3')
const ipv6 = clientAddressResolver('caddy-fixture', { lookup: async () => [{ address: '::1' }] })
await ipv6.refresh()
assert.equal(ipv6.requestIp({
  socket: { remoteAddress: '0:0:0:0:0:0:0:1' }, headers: { 'x-forwarded-for': '2001:0db8:0:0:0:0:0:1' },
}), '2001:db8::1')
console.log('Client address: direct sockets, single trusted proxy, DNS changes and expiry passed')
