import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { registerHooks } from 'node:module'
import { Server } from 'node:net'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist', import.meta.url))
const host = '127.0.0.1'
const password = randomBytes(10).toString('hex')
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.webp': 'image/webp',
  '.png': 'image/png', '.svg': 'image/svg+xml',
}
await readFile(resolve(dist, 'index.html'))
const caddy = await readFile(new URL('../Caddyfile.site.example', import.meta.url), 'utf8')
const browserPolicy = caddy.match(/^\s*header Content-Security-Policy "([^"]+)"$/m)?.[1]
if (!browserPolicy) throw new Error('Missing local preview CSP')
const spin = server => server.listening ? Promise.resolve() : once(server, 'listening')
const routes = new Map([['/', '/index.html'], ['/admin', '/admin.html'], ['/admin/', '/admin.html']])
let api
let origin
const front = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, origin)
    if (url.pathname.startsWith('/api/')) {
      if (!api?.listening) return res.writeHead(503).end()
      const upstream = request({
        host, port: api.address().port, path: url.pathname + url.search,
        method: req.method, headers: req.headers,
      }, incoming => {
        res.writeHead(incoming.statusCode, incoming.headers)
        incoming.pipe(res)
      })
      upstream.on('error', () => res.destroy())
      return req.pipe(upstream)
    }
    if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end()
    const pathname = routes.get(url.pathname) ?? url.pathname
    const path = resolve(dist, '.' + decodeURIComponent(pathname))
    if (!path.startsWith(dist + sep)) return res.writeHead(404).end()
    const data = await readFile(path)
    res.writeHead(200, {
      'Content-Type': contentTypes[extname(path)] ?? 'application/octet-stream',
      'Content-Security-Policy': browserPolicy,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    }).end(req.method === 'HEAD' ? undefined : data)
  } catch (e) {
    res.writeHead(e.code === 'ENOENT' ? 404 : 400).end()
  }
}).listen(0, host)

try {
  await spin(front)
  origin = 'http://' + host + ':' + front.address().port
  Object.assign(process.env, {
    PORT: '0', SITE_ORIGIN: origin, DB_PATH: ':memory:',
    ADMIN_PASSWORD: password, EVENT_TIME_ZONE: 'Europe/Ulyanovsk',
  })
  const localMail = 'data:text/javascript,' + encodeURIComponent(`
    export const mailEnabled = true
    export async function sendEmailVerificationCode(_email, code) { console.log('Локальный код подтверждения:', code) }
    export async function sendTicketMail() {}
    export async function sendCancellationMail() {}
    export async function sendSupportMail() {}
    export async function sendSupportConfirmation() {}
  `)
  const mailHook = registerHooks({ resolve(specifier, context, next) {
    return specifier === './mailer.mjs' ? { url: localMail, shortCircuit: true } : next(specifier, context)
  } })
  const originalListen = Server.prototype.listen
  Server.prototype.listen = function(port, address, cb) { return originalListen.call(this, 0, host, cb) }
  let database
  try {
    ;({ server: api, database } = await import('../server/index.mjs'))
  } finally {
    mailHook.deregister()
    Server.prototype.listen = originalListen
  }
  await spin(api)
  const venue = {
    id: 'preview-venue', name: 'Проверочный зал', address: 'Тестовый адрес',
    sections: [{ key: 'P', name: 'Партер · ряды 1–7', rows: 7, width: 8, aisle: false }],
  }
  const published = {
    id: 'preview-concert', title: 'Проверочный концерт',
    date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    time: '17:00', venue, theme: {}, contacts: {},
  }
  database.prepare('UPDATE workspace SET value=? WHERE id=1').run(JSON.stringify({
    activeEventId: published.id, venues: [venue],
    events: [{ ...published, venueId: venue.id, published }],
  }))
  console.log('Сайт:', origin)
  console.log('Кабинет:', origin + '/admin')
  console.log('Пароль локального кабинета:', password)
  console.log('База в памяти. Письма не отправляются, коды видны в этом окне.')
} catch (error) {
  front.close()
  api?.close()
  throw error
}
