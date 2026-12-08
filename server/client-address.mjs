import { lookup as resolveHost } from 'node:dns/promises'
import { isIP } from 'node:net'
import { performance } from 'node:perf_hooks'

function address(value) {
  if (typeof value !== 'string') return ''
  const raw = value.trim()
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(raw)?.[1]
  if (mapped && isIP(mapped) === 4) return mapped
  switch (isIP(raw)) {
    case 4: return raw
    case 6: {
      if (raw.includes('%')) return ''
      const normalized = new URL('http://[' + raw + ']').hostname.slice(1, -1)
      const match = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(normalized)
      if (!match) return normalized
      const high = parseInt(match[1], 16)
      const low = parseInt(match[2], 16)
      return [high >> 8, high & 255, low >> 8, low & 255].join('.')
    }
    default: return ''
  }
}

export function clientAddressResolver(proxyHost, { lookup = resolveHost, clock = () => performance.now() } = {}) {
  const name = proxyHost?.trim() || ''
  if (name.length > 253 || (name && !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(name))) {
    throw new Error('Invalid CADDY_CLIENT_IP_PROXY')
  }
  let peer = ''
  let validUntil = 0
  let pending
  function refresh() {
    if (!name) return Promise.resolve()
    if (pending) return pending
    pending = Promise.resolve().then(() => lookup(name, { all: true }))
      .then(records => {
        const addresses = new Set(records.map(record => address(record.address)).filter(Boolean))
        peer = addresses.size === 1 ? [...addresses][0] : ''
        validUntil = clock() + 15_000
      }).catch(() => {
        peer = ''
        validUntil = 0
      }).finally(() => { pending = undefined })
    return pending
  }
  function requestIp(request) {
    const source = address(request.socket.remoteAddress)
    if (source && source === peer && clock() < validUntil) {
      // The single immediate Caddy instance supplies one canonical client address.
      const client = address(request.headers['x-forwarded-for'])
      if (client) return client
    }
    return source || 'unknown'
  }
  return { enabled: Boolean(name), refresh, requestIp }
}
