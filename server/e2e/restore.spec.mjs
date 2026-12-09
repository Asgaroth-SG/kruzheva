import { execFile, fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { simpleParser } from 'mailparser'
import { SMTPServer } from 'smtp-server'

const exec = promisify(execFile)
const staticRoot = fileURLToPath(new URL('../../dist', import.meta.url))
const fixture = fileURLToPath(new URL('./fixtures/restore-api.mjs', import.meta.url))
const backupTool = fileURLToPath(new URL('../../scripts/backup-kruzheva-db.py', import.meta.url))
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' }
const mailAddress = 'restore-fixture@example.test'
const eventId = 'restore-test'
const seatIds = ['P-1-1', 'P-1-2']

test('Письмо с приглашениями и отмена после восстановления снимка SQLite', async ({ page }) => {
  test.setTimeout(60_000)
  const root = await mkdtemp(join(tmpdir(), 'kruzheva-restore-ci-'))
  let app, upstreamPort, front, smtp
  const messages = []
  const user = 'local-smtp-fixture'
  const secret = randomBytes(20).toString('hex')
  const adminPassword = randomBytes(20).toString('hex')
  const certificate = join(root, 'cert.pem')
  const key = join(root, 'key.pem')

  async function stopApi() {
    if (!app) return
    const process = app
    app = undefined
    upstreamPort = undefined
    if (process.exitCode !== null || process.signalCode !== null) return
    const ended = once(process, 'exit')
    process.kill('SIGTERM')
    await ended
  }

  try {
    await exec('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost',
      '-keyout', key, '-out', certificate], { timeout: 8000 })
    smtp = new SMTPServer({
      secure: true, key: await readFile(key), cert: await readFile(certificate),
      onAuth(auth, _session, callback) {
        if (auth.username !== user || auth.password !== secret) return callback(Error('Fixture credentials required'))
        callback(null, { user })
      },
      onRcptTo(address, _session, callback) {
        callback(address.address === mailAddress ? null : Error('Synthetic recipient required'))
      },
      onData(stream, _session, callback) {
        simpleParser(stream, { skipImageLinks: true }).then(mail => {
          messages.push(mail)
          callback(null)
        }, callback)
      },
    })
    await new Promise((resolve, reject) => {
      smtp.once('error', reject)
      smtp.listen(0, '127.0.0.1', resolve)
    })

    const policy = (await readFile(new URL('../../Caddyfile.site.example', import.meta.url), 'utf8'))
      .match(/^\s*header Content-Security-Policy "([^"]+)"$/m)?.[1]
    expect(policy).toBeTruthy()
    front = createServer(async (req, res) => {
      try {
        const path = new URL(req.url, 'http://127.0.0.1').pathname
        if (path.startsWith('/api/')) {
          if (!upstreamPort) return res.writeHead(503).end()
          const proxy = request({ host: '127.0.0.1', port: upstreamPort, path: req.url,
            method: req.method, headers: req.headers }, response => {
            res.writeHead(response.statusCode, response.headers)
            response.pipe(res)
          })
          proxy.on('error', () => res.writeHead(502).end())
          req.pipe(proxy)
          return
        }
        const file = resolve(staticRoot, '.' + decodeURIComponent(path))
        if (!file.startsWith(staticRoot + sep)) return res.writeHead(404).end()
        const body = await readFile(file)
        res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream',
          'Content-Security-Policy': policy }).end(body)
      } catch (error) {
        res.writeHead(error.code === 'ENOENT' ? 404 : 500).end()
      }
    }).listen(0, '127.0.0.1')
    await once(front, 'listening')
    const origin = 'http://127.0.0.1:' + front.address().port

    async function startApi(path, seed) {
      app = fork(fixture, [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: {
        ...process.env, PORT: '0', DB_PATH: path, SITE_ORIGIN: origin, ADMIN_PASSWORD: adminPassword,
        RESTORE_TEST_SEED: seed ? 'yes' : 'no', EVENT_TIME_ZONE: 'Europe/Ulyanovsk',
        CADDY_CLIENT_IP_PROXY: '', SMTP_ENABLED: seed ? 'true' : 'false',
        SMTP_HOST: '127.0.0.1', SMTP_TLS_SERVERNAME: 'localhost', SMTP_PORT: String(smtp.server.address().port),
        SMTP_SECURE: 'true', SMTP_USER: user, SMTP_PASSWORD: secret,
        SMTP_FROM_EMAIL: 'sender@example.test', SMTP_FROM_NAME: 'Кружева · тест',
        NODE_EXTRA_CA_CERTS: certificate, XDG_CACHE_HOME: root,
      } })
      upstreamPort = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('API did not start')), 8000)
        app.once('message', data => { clearTimeout(timer); resolve(data.port) })
        app.once('exit', code => { clearTimeout(timer); reject(Error('API exit: ' + code)) })
        app.once('error', error => { clearTimeout(timer); reject(error) })
      })
      expect(upstreamPort).toBeGreaterThan(0)
    }
    const post = (path, data) => page.request.post(origin + path, { data, headers: { Origin: origin } })
    const seats = async () => (await (await page.request.get(origin + '/api/public/seats?event=' + eventId)).json())
      .reservations.flatMap(record => record.places.map(place => place.id)).sort()

    const original = join(root, 'original.sqlite')
    const snapshot = join(root, 'snapshot.sqlite')
    const after = join(root, 'restored', 'kruzheva.sqlite')
    await startApi(original, true)
    const ticket = { id: randomBytes(12).toString('hex'), email: mailAddress,
      emailVerificationToken: randomBytes(32).toString('hex'), lastName: 'Тестова', firstName: 'Анна', middleName: '',
      phone: '+79001234567', places: seatIds.map(id => ({ id })) }
    const checkout = await post('/api/bookings', { eventId, consent: true, consentVersion: '1.0', ticket,
      layout: JSON.stringify(['restore-hall', [['P', 'Партер', [1, 4, false]]]]) })
    expect((await checkout.json()).result).toBe('pending')
    await expect.poll(() => messages.length).toBe(1)
    const code = messages[0].text.match(/\b\d{6}\b/)?.[0]
    expect(code).toBeTruthy()
    const result = await post('/api/bookings/checkout', { id: ticket.id, token: ticket.emailVerificationToken, action: 'confirm', code })
    expect((await result.json()).result).toBe('saved')
    await expect.poll(() => messages.length, { timeout: 15_000 }).toBe(2)
    const mail = messages[1]
    const links = [...mail.text.matchAll(/http:\/\/127\.0\.0\.1:\d+\/invitation\.html#token=[A-Za-z0-9_-]{43}/g)].map(entry => entry[0])
    const manage = mail.text.match(/http:\/\/127\.0\.0\.1:\d+\/manage-booking\.html#token=[A-Za-z0-9_-]{43}/)?.[0]
    expect(links).toHaveLength(2)
    expect(manage).toBeTruthy()
    expect(await seats()).toEqual(seatIds)
    await expect.poll(async () => (await (await post('/api/bookings/checkout', {
      id: ticket.id, token: ticket.emailVerificationToken, action: 'status',
    })).json()).mailDelivery).toBe('accepted')

    await exec('python3', [backupTool, original, snapshot], { timeout: 8000 })
    await stopApi()
    await mkdir(join(root, 'restored'), { mode: 0o700 })
    await copyFile(snapshot, after)
    await startApi(after, false)
    expect(await seats()).toEqual(seatIds)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(links[0])
    await expect(page.locator('#invitation-guest')).toHaveText('Тестова Анна')
    await expect(page.locator('#invitation-qr')).toBeVisible()
    await page.goto(manage)
    await page.locator('#manage-places input[value="P-1-1"]').check()
    await page.locator('#manage-next').click()
    await page.getByRole('button', { name: 'Подтвердить отмену', exact: true }).click()
    await expect(page.locator('#manage-result')).toBeVisible()
    expect(await seats()).toEqual(['P-1-2'])
    const claim = async url => post('/api/tickets/claim', { token: new URLSearchParams(new URL(url).hash.slice(1)).get('token') })
    expect((await claim(links[0])).status()).toBe(404)
    expect((await claim(links[1])).status()).toBe(200)
    expect(messages).toHaveLength(2)
  } finally {
    await stopApi()
    if (front) { front.closeAllConnections(); await new Promise(resolve => front.close(resolve)) }
    if (smtp) await new Promise(resolve => smtp.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
})
