import { once } from 'node:events'
import { createServer, request } from 'node:http'

const proxy = createServer((req, res) => {
  const upstream = request({
    host: '127.0.0.1', port: server.address().port,
    path: req.url, method: req.method, headers: req.headers,
  }, response => {
    res.writeHead(response.statusCode, response.headers)
    response.pipe(res)
  })
  upstream.on('error', () => res.writeHead(502).end())
  req.pipe(upstream)
}).listen(0, '127.0.0.1')
let server, database
try {
  await once(proxy, 'listening')
  const origin = 'http://127.0.0.1:' + proxy.address().port
  Object.assign(process.env, {
    PORT: '0',
    DB_PATH: ':memory:',
    SITE_ORIGIN: origin,
    TEST_ORIGIN: origin,
    ADMIN_PASSWORD: 'test-password-12345',
    SMTP_ENABLED: 'false',
  })
  ;({ server, database } = await import('./index.mjs'))
  if (!server.listening) await once(server, 'listening')
  await import('./integration-check.mjs')
} finally {
  await Promise.all([proxy, server].filter(Boolean).map(listener =>
    new Promise(resolve => listener.close(resolve))))
  database?.close()
}
