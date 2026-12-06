import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

const dist = fileURLToPath(new URL('../../dist', import.meta.url))
const types = { '.js': 'application/javascript', '.html': 'text/html', '.json': 'application/json', '.css': 'text/css' }
let front, origin
test.beforeAll(async () => {
  front = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/fixture.html') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html>')
    const file = resolve(dist, '.' + path)
    if (!file.startsWith(dist + sep)) return res.writeHead(404).end()
    try {
      const body = await readFile(file)
      res.writeHead(200, { 'Content-Type': (types[extname(file)] || 'application/octet-stream') + '; charset=utf-8' }).end(body)
    } catch { res.writeHead(404).end() }
  }).listen(0, '127.0.0.1')
  await once(front, 'listening')
  origin = 'http://127.0.0.1:' + front.address().port
})
test.afterAll(async () => {
  if (front) await new Promise(resolve => front.close(resolve))
})

const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const html = (status) => ({ status, contentType: 'text/html', body: '<!doctype html><title>Proxy response</title>' })
const healthy = json({ workspace: { events: [], venues: [] }, reservations: {}, blocks: {}, revision: 1 })

for (const [label, marker, api, expected] of [
  ['absent marker and missing API', html(404), html(404), 'unavailable'],
  ['absent marker and HTML fallback', html(404), html(200), 'unavailable'],
  ['server marker and API unavailable', json({ server: true }), html(503), 'unavailable'],
  ['server marker and invalid public state', json({ server: true }), json({}), 'unavailable'],
  ['explicit demo and missing API', json({ server: false }), html(404), 'demo'],
  ['explicit demo and API failure', json({ server: false }), html(503), 'unavailable'],
  ['explicit demo and healthy API', json({ server: false }), healthy, 'server'],
  ['unknown marker and healthy API', null, healthy, 'server'],
]) {
  test(label, async ({ page }) => {
    await page.route('**/server-mode.json', route => marker ? route.fulfill(marker) : route.abort())
    await page.route(url => url.pathname === '/api/public', route => route.fulfill(api))
    await page.goto(origin + '/fixture.html')
    const result = await page.evaluate(async () => {
      const { i: initialize, a: isServer } = await import('/assets/demo-events-flow-v3.js')
      try {
        await initialize()
        return isServer() ? 'server' : 'demo'
      } catch {
        return 'unavailable'
      }
    })
    expect(result).toBe(expected)
  })
}

for (const [description, marker, apiResponse, demo] of [
  ['Рабочий сайт', json({ server: true }), healthy, false],
  ['Серверное демо', json({ server: true, demo: true }), healthy, true],
  ['Локальное демо', json({ server: false }), html(404), true],
  ['Сбой сервера', json({ server: true, demo: true }), html(503), false],
  ['Локальный маркер при активном API', json({ server: false }), healthy, false],
]) {
  test(description + ': явная маркировка в подвале', async ({ page }) => {
    await page.route('**/server-mode.json', route => route.fulfill(marker))
    await page.route(url => url.pathname === '/api/public', route => route.fulfill(apiResponse))
    for (const route of ['/index.html', '/hall.html', '/contacts.html']) {
      const markerResponse = page.waitForResponse('**/server-mode.json')
      const dataResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/public')
      await page.goto(origin + route)
      await Promise.all([markerResponse, dataResponse])
      await page.waitForLoadState('load')
      const label = page.locator('[data-public-site-label]')
      await expect(label).toHaveText(demo ? 'Демо-сайт оформления приглашений' : 'Сайт оформления приглашений')
      if (route === '/hall.html') {
        const note = page.locator('#guest-form .form-note')
        const local = description === 'Локальное демо'
        await expect(note).toHaveText(local ? 'Демо-приглашение сформируется в вашем браузере.'
          : 'После оформления здесь можно будет открыть и скачать приглашения.')
      }
    }
  })
}

test('hall shows load error and does not offer seats when data is unavailable', async ({ page }) => {
  await page.route('**/server-mode.json', route => route.fulfill(html(404)))
  await page.route(url => url.pathname === '/api/public', route => route.fulfill(html(404)))
  await page.goto(origin + '/hall.html')
  await expect(page.getByText('Не удалось загрузить схему зала', { exact: true })).toBeVisible({ timeout: 5000 })
  await expect(page.locator('button.seat')).toHaveCount(0)
  await expect(page.locator('#checkout')).toBeHidden()
})
