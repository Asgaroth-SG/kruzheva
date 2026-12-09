import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { Server } from 'node:net'
import { registerHooks } from 'node:module'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import { expect, test } from '@playwright/test'

const staticRoot = fileURLToPath(new URL('../../dist', import.meta.url))
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png',
  '.svg': 'image/svg+xml',
}
const eventId = 'test-01-event'
const seatId = 'P-1-1'
const email = 'checkout@example.test'
const mail = globalThis.test01Mail = { codes: [], tickets: [], cancellations: [] }
let front, api, database, origin

test.beforeAll(async () => {
  const caddy = await readFile(new URL('../../Caddyfile.site.example', import.meta.url), 'utf8')
  const browserPolicy = caddy.match(/^\s*header Content-Security-Policy "([^"]+)"$/m)?.[1]
  if (!browserPolicy) throw Error('Caddy Content-Security-Policy fixture missing')
  // Serve the committed static build and forward API traffic, as on the deployed site.
  front = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, origin).pathname
      if (path.startsWith('/api/')) {
        const upstream = request({
          host: '127.0.0.1', port: api.address().port,
          path: req.url, method: req.method, headers: req.headers,
        }, response => {
          res.writeHead(response.statusCode, response.headers)
          response.pipe(res)
        })
        upstream.on('error', () => res.writeHead(502).end())
        req.pipe(upstream)
        return
      }
      const file = resolve(staticRoot, '.' + decodeURIComponent(path))
      if (!file.startsWith(staticRoot + sep)) return res.writeHead(404).end()
      const body = await readFile(file)
      res.writeHead(200, { 'Content-Type': contentTypes[extname(file)] || 'application/octet-stream', 'Content-Security-Policy': browserPolicy }).end(body)
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500).end()
    }
  }).listen(0, '127.0.0.1')
  await once(front, 'listening')
  origin = 'http://127.0.0.1:' + front.address().port
  Object.assign(process.env, {
    PORT: '0', SITE_ORIGIN: origin, DB_PATH: ':memory:',
    ADMIN_PASSWORD: 'test-01-local-fixture', EVENT_TIME_ZONE: 'Europe/Ulyanovsk',
  })
  const stub = 'data:text/javascript,' + encodeURIComponent(`
    const mail = globalThis.test01Mail
    export const mailEnabled = true
    export async function sendEmailVerificationCode(email, code) { mail.codes.push({ email, code }) }
    export async function sendTicketMail(email, entries) {
      mail.tickets.push({ email, entries })
      if (mail.failFor === email) throw Error('Synthetic SMTP failure')
    }
    export async function sendOrganizerLinkMail() {}
    export async function sendCancellationMail(email, event, link) { mail.cancellations.push({ email, link }) }
    export async function sendSupportMail() {}
    export async function sendSupportConfirmation() {}
  `)
  const originalListen=Server.prototype.listen
  Server.prototype.listen=function(port, host, cb) { return originalListen.call(this, 0, '127.0.0.1', cb) }
  const hook = registerHooks({
    resolve(specifier, context, next) {
      return specifier === './mailer.mjs' ? { url: stub, shortCircuit: true } : next(specifier, context)
    },
  })
  try {
    ;({ server: api, database } = await import('../index.mjs'))
  } finally {
    hook.deregister()
    Server.prototype.listen=originalListen
  }
  if (!api.listening) await once(api, 'listening')
  const venue = { id: 'test-hall', name: 'Проверочный зал', address: '', sections: [
    { key: 'P', name: 'Партер', rows: 3, width: 6, aisle: false },
  ] }
  const published = {
    id: eventId, title: 'Проверочный концерт',
    date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    time: '17:00', venue, theme: {}, contacts: {},
  }
  database.prepare('UPDATE workspace SET value=? WHERE id=1').run(JSON.stringify({
    activeEventId: eventId, venues: [venue],
    events: [{ ...published, venueId: venue.id, published }],
  }))
})

test.afterAll(async () => {
  await Promise.all([front, api].filter(Boolean).map(server =>
    new Promise(resolve => server.close(resolve))))
  database?.close()
})

test('Импорт JSON показывает изменения до записи и позволяет отказаться', async ({ page }) => {
  const state = () => database.prepare('SELECT value,revision FROM workspace WHERE id=1').get()
  const original = state()
  const workspace = JSON.parse(original.value)
  workspace.events[0].title = 'Концерт из проверенного JSON'
  const backup = { format: 'kruzheva-backup-v1', workspace, bookings: {}, blocks: {} }
  const staleId = 'import-stale-checkout'
  database.prepare('INSERT INTO pending_invitations (id,token_hash,event_id,layout,hold_token,expires_at,value,issued) VALUES (?,?,?,?,?,?,?,1)')
    .run(staleId,'synthetic-hash',eventId,'layout','hold',Date.now()-1,JSON.stringify({email:'synthetic@example.test',places:[]}))
  const pendingExists = () => Boolean(database.prepare('SELECT 1 FROM pending_invitations WHERE id=?').get(staleId))
  const file = (data) => ({ name: 'test-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  try {
    await page.setViewportSize({ width: 320, height: 740 })
    await page.goto(origin + '/admin.html')
    await page.locator('#admin-password').fill(process.env.ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await expect(page.locator('#admin-logout')).toBeVisible()
    const upload = page.locator('#import-backup')
    const dialog = page.getByRole('dialog', { name: 'Импортировать данные из JSON?' })
    await upload.setInputFiles(file(backup))
    await expect(dialog.getByRole('table', { name: 'Что заменит импорт' })).toBeVisible()
    await expect(dialog.locator('#import-backup-date')).toHaveText('В файле не указана дата экспорта.')
    await expect(dialog.locator('#import-before-events')).toHaveText('1')
    await expect(dialog.locator('#import-after-bookings')).toHaveText('0')
    await expect(dialog.getByRole('button', { name: 'Назад' })).toBeFocused()
    const box = await dialog.boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(320)
    expect(state()).toEqual(original)
    await dialog.getByRole('button', { name: 'Назад' }).click()
    await expect(dialog).toBeHidden()
    expect(state()).toEqual(original)
    await upload.setInputFiles(file({ ...backup, blocks: null }))
    await expect(page.locator('#admin-status')).toContainText('Этот файл не подходит')
    await expect(dialog).toBeHidden()
    expect(state()).toEqual(original)
    await upload.setInputFiles(file({ ...backup, exportedAt: '2026-12-01T10:00:00.000Z' }))
    await expect(dialog.locator('#import-backup-date')).toContainText('Дата экспорта:')
    await dialog.getByRole('button', { name: 'Импортировать JSON' }).click()
    await expect.poll(() => state().revision).toBe(original.revision + 1)
    expect(JSON.parse(state().value).events[0].title).toBe('Концерт из проверенного JSON')
    expect(pendingExists()).toBe(false)
  } finally {
    database.prepare('DELETE FROM pending_invitations WHERE id=?').run(staleId)
    database.prepare('UPDATE workspace SET value=?,revision=? WHERE id=1').run(original.value, original.revision)
  }
})

test('Зритель оформляет и отменяет электронное приглашение', { tag: '@cross-browser' }, async ({ context, page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const hall = origin + '/hall.html?event=' + eventId
  const seat = page.locator('button[data-seat="' + seatId + '"]')

  await test.step('Выбрать место и запросить код по почте', async () => {
    await page.goto(hall)
    await expect(seat).toBeEnabled()
    const beforeBooking = await page.evaluate(() => performance.getEntriesByType('resource').map(e => new URL(e.name).pathname))
    expect(beforeBooking).not.toContain('/assets/invitation-pdf.js')
    expect(beforeBooking).not.toContain('/assets/browser-BeMEBtOm.js')
    await seat.click()
    await page.getByRole('button', { name: 'Оформить приглашение', exact: true }).click()
    // Mirror the form's minimum time before accepting a visitor's submission.
    const formReady = delay(1250)
    await page.getByLabel('Фамилия', { exact: true }).fill('Иванова')
    await page.getByLabel('Имя', { exact: true }).fill('Анна')
    await page.getByLabel('Номер телефона', { exact: true }).fill('+7 900 123-45-67')
    await page.locator('#guest-form').getByLabel('Электронная почта', { exact: true }).fill(email)
    const policy = page.locator('#guest-form .legal-form-note a')
    await expect(policy).toBeVisible()
    await expect(policy).toHaveAttribute('href','/privacy')
    await expect(policy).toHaveAttribute('target','_blank')
    await expect(page.locator('#guest-consent')).not.toBeChecked()
    await page.locator('#guest-consent').check()
    await formReady
    await page.getByRole('button', { name: 'Получить код', exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Код из письма', exact: true })).toBeVisible()
    await expect(page.locator('#ticket-checkout-time')).toBeVisible()
    expect(mail.codes.map(message => message.email)).toEqual([email])
    expect(mail.tickets).toHaveLength(0)
    expect(database.prepare('SELECT count(*) AS count FROM ticket_links').get().count).toBe(0)
  })

  await test.step('Подтвердить почту и открыть выданное приглашение', async () => {
    await page.getByRole('textbox', { name: 'Код из письма', exact: true }).fill(mail.codes[0].code)
    await page.getByRole('button', { name: 'Подтвердить электронную почту', exact: true }).click()
    await expect(page.locator('#ticket-heading')).toBeVisible()
    await expect(page.locator('#seat-invitation-list > li')).toHaveCount(1)
    expect(mail.tickets.map(message => message.email)).toEqual([email])
    const [ticket] = mail.tickets[0].entries
    expect(mail.tickets[0].entries).toHaveLength(1)
    expect(ticket.record.places.map(place => place.id)).toEqual([seatId])
    let pdfTries = 0
    await page.route('**/assets/invitation-pdf.js*', route => {
      pdfTries++
      return pdfTries === 1 ? route.abort('failed') : route.continue()
    })
    await page.locator('#ticket-download-pdf').click()
    await expect(page.locator('#ticket-save-error')).toContainText('Не удалось скачать приглашения')
    await page.locator('#ticket-download-pdf').click()
    await expect(page.locator('#ticket-pdf-ready')).toBeVisible({timeout:4000})
    expect(pdfTries).toBe(2)
    const fetchedPdf = page.waitForEvent('download')
    await page.locator('#ticket-pdf-ready').click()
    const downloadPdf = await fetchedPdf
    expect(downloadPdf.suggestedFilename()).toBe('kruzheva-invitation.pdf')
    const pdf = await readFile(await downloadPdf.path())
    expect(pdf.subarray(0,5).toString()).toBe('%PDF-')
    expect(pdf.length).toBeGreaterThan(1000)
    let interrupted = false
    const claimRoute = async route => {
      if (!interrupted) { interrupted = true; return route.abort('failed') }
      await route.continue()
    }
    await page.route('**/api/tickets/claim', claimRoute)
    await page.goto(ticket.link)
    await expect(page.getByRole('button', { name: 'Попробовать ещё раз', exact: true })).toBeVisible()
    await expect(page.locator('#invitation-content')).toBeHidden()
    expect(await page.evaluate(() => location.hash.startsWith('#token='))).toBe(true)
    await page.reload()
    await expect(page.getByText('Иванова Анна', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => location.hash)).toBe('')
    await page.unroute('**/api/tickets/claim', claimRoute)
    await page.goto(hall)
    await expect(seat).toHaveClass(/\boccupied\b/)
    await expect(seat).toBeDisabled()
  })

  await test.step('Отменить приглашение по ссылке из письма', async () => {
    let interrupted = false
    await page.route('**/api/bookings/manage', async route => {
      if (!interrupted) { interrupted = true; return route.abort('failed') }
      await route.continue()
    })
    await page.goto(mail.tickets[0].entries[0].manageLink)
    expect(await page.evaluate(() => location.hash.startsWith('#token='))).toBe(true)
    await page.getByRole('button', { name: 'Попробовать ещё раз', exact: true }).click()
    await page.getByRole('button', { name: 'Подтвердить отмену', exact: true }).click()
    expect(await page.evaluate(() => location.hash)).toBe('')
    await expect(page.getByRole('heading', { name: 'Приглашение отменено', exact: true })).toBeVisible()
  })

  await test.step('Убедиться, что освобождённое место снова можно выбрать', async () => {
    await page.goto(hall)
    await expect(seat).not.toHaveClass(/\boccupied\b/)
    await expect(seat).toBeEnabled()
    await seat.click()
    await expect(page.locator('#cart-count')).toContainText('Выбрано 1')
    expect(errors).toEqual([])
  })
})

test('Зритель видит повторную отправку и принятие письма сервером', async ({ context, page }) => {
  const recipient = 'smtp-retry@example.test'
  mail.failFor = recipient
  try {
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.goto(origin + '/hall.html?event=' + eventId)
    await page.locator('button[data-seat="P-1-2"]').click()
    await page.getByRole('button', { name: 'Оформить приглашение', exact: true }).click()
    const formReady = delay(1250)
    await page.getByLabel('Фамилия', { exact: true }).fill('Иванова')
    await page.getByLabel('Имя', { exact: true }).fill('Анна')
    await page.getByLabel('Номер телефона', { exact: true }).fill('+7 900 123-45-67')
    await page.locator('#guest-form').getByLabel('Электронная почта', { exact: true }).fill(recipient)
    await page.locator('#guest-consent').check()
    await formReady
    await page.getByRole('button', { name: 'Получить код', exact: true }).click()
    const code = page.getByRole('textbox', { name: 'Код из письма', exact: true })
    await expect(code).toBeVisible()
    await code.fill(mail.codes.find(message => message.email === recipient).code)
    await page.getByRole('button', { name: 'Подтвердить электронную почту', exact: true }).click()
    await expect(page.locator('#ticket-mail-status')).toContainText('Отправляем письмо с приглашениями')
    await expect(page.locator('#seat-invitation-list > li')).toHaveCount(1)
    const bookingId = mail.tickets.find(message => message.email === recipient).entries[0].record.bookingId
    mail.failFor = undefined
    database.prepare('UPDATE checkout_mail_jobs SET next_at=0 WHERE reservation_id=?').run(bookingId)
    await expect(page.locator('#ticket-mail-status')).toContainText('Приглашения отправлены на почту', { timeout: 9000 })
    await expect(page.locator('#ticket-mail-status')).toContainText('Если письма нет во «Входящих», проверьте папку «Спам».')
    await expect(page.locator('#ticket-mail-status + .ticket-seat-actions')).toHaveCSS('margin-top', '12px')
    expect(mail.tickets.filter(message => message.email === recipient)).toHaveLength(2)
    await page.locator('.close-dialog').click()
    await page.locator('#open-saved-tickets').click()
    await page.getByRole('button', { name: 'Отменить приглашение', exact: true }).click()
    await page.locator('#recover-email').fill(recipient)
    await page.getByRole('button', { name: 'Отправить ссылку' }).click()
    await expect(page.locator('#saved-tickets-title')).toHaveText('Проверьте электронную почту')
    await expect.poll(() => mail.cancellations.filter(message => message.email === recipient).length).toBe(1)
    await page.goto(mail.cancellations.find(message => message.email === recipient).link)
    await page.getByRole('button', { name: 'Подтвердить отмену', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Приглашение отменено', exact: true })).toBeVisible()
  } finally { mail.failFor = undefined }
})

test('После подтверждения почты виден весь список активных броней', async ({ context, page }) => {
  const recipient = 'history@example.test'
  const historicalEvent = 'recovery-history-event'
  const saved = database.prepare('SELECT value FROM workspace WHERE id=1').get().value
  const workspace = JSON.parse(saved)
  const template = workspace.events[0]
  const historicalVenue = { ...template.published.venue, id: 'recovery-history-hall',
    sections: [{ key: 'P', name: 'Партер', rows: 8, width: 8, aisle: false }] }
  const published = { ...template.published, id: historicalEvent, venue: historicalVenue }
  workspace.events.push({ ...template, id: historicalEvent, venueId: historicalVenue.id, published })
  workspace.venues.push(historicalVenue)
  const save = database.prepare('UPDATE workspace SET value=? WHERE id=1')
  const insert = database.prepare('INSERT INTO reservations (id,event_id,value) VALUES (?,?,?)')
  save.run(JSON.stringify(workspace))
  try {
    for (let n = 0; n < 43; n++) {
      const row = Math.floor(n / 8) + 1
      const number = n % 8 + 1
      const id = 'history-' + String(n + 1).padStart(2, '0')
      insert.run(id, historicalEvent, JSON.stringify({
        id, guest: 'Зритель ' + (n + 1), email: recipient, emailVerified: true,
        places: [{ id: 'P-' + row + '-' + number, section: 'Партер', row, number }],
      }))
    }
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.goto(origin + '/hall.html?event=' + historicalEvent)
    await page.locator('#open-saved-tickets').click()
    await page.locator('#recover-email').fill(recipient)
    await page.locator('#recover-ticket-form button[type=submit]').click()
    const code = page.getByRole('textbox', { name: 'Код из письма', exact: true })
    await expect(code).toBeVisible()
    await code.fill(mail.codes.find(message => message.email === recipient).code)
    await page.getByRole('button', { name: 'Подтвердить электронную почту', exact: true }).click()
    const results = page.locator('#saved-tickets-list')
    await expect(results.locator('.saved-ticket')).toHaveCount(43)
    await expect(results.getByText('Зритель 43', { exact: true })).toBeVisible()
  } finally {
    database.prepare('DELETE FROM reservations WHERE event_id=?').run(historicalEvent)
    save.run(saved)
  }
})

const slowTicket = {
  ticket: { id: 'TEST-TICKET-01', bookingId: 'ticket-fixture-booking', guest: 'Проверочный зритель',
    places: [{ id: 'P-1-1', section: 'Партер', row: '1', number: 1 }] },
  event: { id: 'ticket-fixture-event', title: 'Проверочный концерт', date: '2099-12-01',
    time: '18:00', theme: {}, venue: { name: 'Проверочный зал' } },
}
const claimPath = '/api/tickets/claim'
const fixtureHash = '#token=' + 'T'.repeat(43)

test('Приглашение: данные и QR скрыты, пока открывается ссылка', { tag: '@cross-browser' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  let release
  const gate = new Promise(resolve => { release = resolve })
  const pending = page.waitForRequest(request => new URL(request.url()).pathname === claimPath)
  await page.route(url => url.pathname === claimPath, async route => {
    await gate
    await route.fulfill({ json: slowTicket })
  })
  try {
    await page.goto(origin + '/invitation.html' + fixtureHash, { waitUntil: 'commit' })
    await pending
    await expect(page.locator('#invitation-status')).toBeVisible()
    await expect(page.locator('#invitation-qr')).toBeHidden()
    await expect(page.locator('#invitation-guest')).toBeEmpty()
    await expect(page.locator('#invitation-save')).toBeHidden()
    const home = page.getByRole('link', { name: 'На главную' })
    await home.focus()
    release()
    await expect(page.locator('#invitation-status')).toBeHidden()
    await expect(page.locator('#invitation-guest')).toHaveText('Проверочный зритель')
    await expect(page.locator('#invitation-qr')).toBeVisible()
    await expect(page.locator('#invitation-save')).toBeEnabled()
    await expect(home).toBeFocused()
    await expect(page).toHaveURL(origin + '/invitation.html')
  } finally { release() }
})

test('Приглашение: ожидание прерывается и кнопка повторяет запрос по той же ссылке', async ({ page }) => {
  let count = 0
  let release
  const gate = new Promise(resolve => { release = resolve })
  await page.route(url => url.pathname === claimPath, async route => {
    if (++count === 1) {
      await gate
      // The first browser request has already timed out.
      await route.abort().catch(() => {})
    } else await route.fulfill({ json: slowTicket })
  })
  try {
    await page.goto(origin + '/invitation.html' + fixtureHash, { waitUntil: 'commit' })
    const error = page.getByRole('alert')
    await expect(error).toContainText('Не удалось открыть приглашение', { timeout: 16000 })
    await expect(page.locator('#invitation-content')).toBeHidden()
    await expect(page).toHaveURL(origin + '/invitation.html' + fixtureHash)
    release()
    await page.getByRole('button', { name: 'Попробовать ещё раз' }).click()
    await expect(page.locator('#invitation-guest')).toHaveText('Проверочный зритель')
    await expect(page).toHaveURL(origin + '/invitation.html')
    expect(count).toBe(2)
  } finally { release() }
})

test('Приглашение: истёкшая ссылка не предлагает повторять запрос', async ({ page }) => {
  await page.route(url => url.pathname === claimPath, route => route.fulfill({
    status: 410, json: { error: 'Ссылка устарела. Запросите приглашение ещё раз.' },
  }))
  await page.goto(origin + '/invitation.html' + fixtureHash)
  await expect(page.getByRole('alert')).toContainText('Ссылка устарела')
  await expect(page.locator('#invitation-content')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Попробовать ещё раз', includeHidden: true })).toBeHidden()
})

for (const knownServer of [true, false]) {
  const branch = knownServer ? 'проверка места отвечает 503' : 'настройки сервера недоступны'
  test('Приглашение: сохранённая копия ожидает проверки, если ' + branch, async ({ page }) => {
    const saved = knownServer ? { ...slowTicket, server: true } : slowTicket
    await page.addInitScript(data => sessionStorage.setItem('kruzheva-opened-invitation-v1', JSON.stringify(data)), saved)
    let unavailable = true
    let seatChecks = 0
    await page.route('**/server-mode.json', route => route.fulfill(unavailable
      ? { status: 503, json: { error: 'Fixture offline' } } : { json: { server: true } }))
    await page.route(url => url.pathname === '/api/public/seats', route => {
      seatChecks++
      return route.fulfill(unavailable ? {status:503, json:{error:'Fixture offline'}} : { json: {
        reservations: [{ id: slowTicket.ticket.bookingId, places: slowTicket.ticket.places }],
      } })
    })
    await page.goto(origin + '/invitation.html#local')
    await expect(page.getByRole('alert')).toContainText('Не удалось открыть приглашение')
    await expect(page.locator('#invitation-content')).toBeHidden()
    expect(seatChecks).toBe(knownServer ? 1 : 0)
    unavailable = false
    await page.getByRole('button', { name: 'Попробовать ещё раз' }).click()
    await expect(page.locator('#invitation-guest')).toHaveText('Проверочный зритель')
    expect(seatChecks).toBe(knownServer ? 2 : 1)
  })
}

const slowEventNow = new Date('2026-12-06T14:00:00Z')
const slowEventDates = {
  open: { time: '19:00', endTime: '20:00' },
  closed: { time: '19:00', endTime: '20:00', bookingClosed: true },
  underway: { time: '17:00', endTime: '19:00' },
  finished: { time: '17:00', endTime: '17:30' },
}
const slowVenue = { id: 'slow-venue', name: 'Зал медленной проверки', address: 'Тестовый адрес', sections: [
  { key: 'P', name: 'Партер', rows: 1, width: 3 },
] }

for (const state of ['open', 'closed', 'underway', 'finished', 'unavailable']) {
  for (const route of ['hall', 'contacts']) {
    test('Медленная загрузка: ' + route + ' / ' + state, route === 'hall' ? { tag: '@cross-browser' } : {}, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.clock.setFixedTime(slowEventNow)
      const fixtureId = 'slow-event'
      const event = {
        id: fixtureId, title: 'Проверочный концерт', date: '2026-12-06', endDate: '2026-12-06',
        venue: slowVenue, theme: {}, contacts: {}, ...slowEventDates[state],
      }
      const payload = {
        workspace: { activeEventId: fixtureId, events: [{...event, venueId: slowVenue.id, published: event}], venues: [slowVenue] },
        reservations: {}, blocks: {}, revision: 1, mailEnabled: true, eventTimeZone: 'Europe/Ulyanovsk',
      }
      const stored = route === 'hall' && state === 'finished'
        ? [{ id: 'existing-fixture-booking', guest: 'Тестовый зритель', places: [
          { id: 'P-1-1', section: 'Партер', row: '1', number: 1 },
        ] }]
        : []
      if (stored.length) await page.addInitScript(({fixtureId, stored}) => {
        localStorage.setItem('kruzheva-my-tickets-v1-' + fixtureId, JSON.stringify(stored))
      }, {fixtureId, stored})
      let release
      const gate = new Promise(resolve => { release = resolve })
      const marker = page.waitForRequest(request => new URL(request.url()).pathname === '/api/public')
      await page.route(url => url.pathname === '/api/public', async interception => {
        await gate
        await interception.fulfill(state === 'unavailable' ? { status: 503, json: { error: 'Fixture unavailable' } } : { json: payload })
      })
      await page.route(url => url.pathname === '/api/public/seats', interception =>
        interception.fulfill({ json: { eventId: fixtureId, reservations: stored, blocks: [] } }))
      try {
        await page.goto(origin + '/' + route + '.html?event=' + fixtureId, { waitUntil: 'commit' })
        await marker
        const loading = page.locator('#event-page-loading')
        await expect(loading).toBeVisible()
        await expect(loading).toHaveRole('status')
        const forbidden = route === 'hall' ? '#checkout' : '#contact-seat-link'
        await expect(page.locator(forbidden)).toBeHidden()
        if (route === 'hall') {
          await expect(page.locator('#hall')).toBeHidden()
          await expect(page.locator('#seat-plan button.seat')).toHaveCount(0)
        } else {
          await expect(page.locator('#contact-date')).toBeHidden()
          await expect(page.locator('#contact-address')).toBeHidden()
        }
        await page.evaluate(({route, state}) => {
          window.loadFlashes = []
          const visible = node => node && node.getClientRects().length && getComputedStyle(node).visibility === 'visible'
          const inspect = () => {
            if (route === 'contacts') {
              const date = document.querySelector('#contact-date')
              if (visible(date) && date.textContent.includes('17 мая')) window.loadFlashes.push('placeholder date')
            }
            if (route === 'hall' && state === 'finished' && visible(document.querySelector('.booking-grid')))
              window.loadFlashes.push('map after event')
            window.loadFlashFrame = requestAnimationFrame(inspect)
          }
          window.loadFlashFrame = requestAnimationFrame(inspect)
        }, {route, state})
        release()
        if (state === 'unavailable') {
          await expect(loading).toHaveRole('alert')
          await expect(loading).toContainText(route === 'hall' ? 'Не удалось загрузить схему зала' : 'Не удалось загрузить сведения о концерте')
          await expect(page.locator(forbidden)).toBeHidden()
        } else {
          await expect(loading).toBeHidden()
          if (route === 'contacts') {
            await expect(page.locator('#contact-title')).toHaveText(slowVenue.name)
            await expect(page.locator('#contact-address')).toHaveText(slowVenue.address)
            await expect(page.locator('#contact-date')).not.toContainText('17 мая')
            await expect(page.locator('#contact-seat-link')).toHaveText(state === 'open' ? 'Выбрать места' :
              state === 'finished' ? 'Мои приглашения' : 'Посмотреть схему зала')
            if (state !== 'open') await expect(page.locator('#contact-event-status-title')).toHaveText(
              state === 'finished' ? 'Концерт состоялся' : 'Оформление приглашений завершено')
          } else if (state === 'open') {
            await expect(page.locator('#seat-plan button.seat')).toHaveCount(3)
            await page.locator('#seat-plan button.seat').first().press('Enter')
            await expect(page.locator('#checkout')).toBeEnabled()
          } else {
            await expect(page.locator('#checkout')).toBeHidden()
            await expect(page.locator('#booking-closed-title')).toHaveText(
              state === 'finished' ? 'Концерт состоялся' : 'Оформление приглашений завершено')
            if (state === 'finished') {
              await expect(page.locator('.booking-grid')).toBeHidden()
              await expect(page.locator('#seat-plan button.seat')).toHaveCount(0)
            } else {
              await expect(page.locator('.booking-grid')).toBeVisible()
            }
            await page.locator('#booking-closed-tickets').click()
            await expect(page.locator('#saved-tickets-dialog')).toBeVisible()
          }
        }
        const flashed = await page.evaluate(async () => {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          cancelAnimationFrame(window.loadFlashFrame)
          return window.loadFlashes
        })
        expect(flashed).toEqual([])
        if (stored.length) {
          await expect(page.getByText('Тестовый зритель', {exact:true})).toBeVisible()
          await page.getByRole('button', {name:'Открыть приглашение', exact:true}).click()
          await expect(page).toHaveURL(/invitation\.html#local$/)
        }
      } finally { release() }
    })
  }
}

test('Справка открывает контакты выбранного концерта', async ({ page }) => {
  const saved = database.prepare('SELECT value FROM workspace WHERE id=1').get().value
  const workspace = JSON.parse(saved)
  const first = workspace.events[0]
  const secondId = 'test-02-event'
  const venue = { ...first.published.venue, id: 'test-02-hall', name: 'Второй зал', address: 'Тестовая улица, 2' }
  const published = { ...first.published, id: secondId, title: 'Второй концерт', venue, contacts: { phone: '+79991234567' } }
  workspace.venues.push(venue)
  workspace.events.push({ ...first, id: secondId, published })
  const save = database.prepare('UPDATE workspace SET value=? WHERE id=1')
  save.run(JSON.stringify(workspace))
  try {
    await page.goto(origin + '/hall.html?event=' + secondId)
    await page.getByRole('button', { name: 'Открыть помощь' }).click()
    await expect(page.locator('.support-chat-fallback a')).toHaveAttribute('href', origin + '/contacts.html?event=' + secondId)
    await page.getByRole('button', { name: 'Не приходит код подтверждения' }).click()
    await page.getByRole('link', { name: 'Открыть контакты' }).click()
    await expect(page).toHaveURL(origin + '/contacts.html?event=' + secondId)
    await expect(page.locator('#contact-title')).toHaveText('Второй зал')
    await expect(page.locator('#contact-address')).toHaveText('Тестовая улица, 2')
    await expect(page.locator('#contact-phone-link')).toHaveAttribute('href', 'tel:+79991234567')
  } finally { save.run(saved) }
})

for (const width of [320, 360, 390]) {
  test('Нет горизонтальной прокрутки политики и кабинета при ' + width + ' px', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const withinViewport = async () => await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
    await page.goto(origin + '/privacy.html')
    await expect(page.getByRole('heading', { name: 'Политика обработки персональных данных', exact: true })).toBeVisible()
    expect(await withinViewport(), 'privacy page overflow').toBe(true)
    await page.goto(origin + '/admin.html')
    await page.locator('#admin-password').fill(process.env.ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await expect(page.locator('#admin-logout')).toBeVisible()
    for (const panel of ['overview', 'events', 'venues', 'reservations']) {
      await page.locator('button[data-panel="' + panel + '"]').click()
      expect(await withinViewport(), 'admin panel overflow: ' + panel).toBe(true)
      const logout = await page.locator('#admin-logout').boundingBox()
      expect(logout.x + logout.width).toBeLessThanOrEqual(width)
    }
  })
}

test('Архивная статистика доступна в кабинете и обновляется отдельно от бронирований', async ({ page }) => {
  const prior = database.prepare('SELECT * FROM archived_event_totals WHERE event_id=?').get(eventId)
  const write = database.prepare('INSERT OR REPLACE INTO archived_event_totals VALUES (?,?,?)')
  try {
    write.run(eventId,3,7)
    const publicResponse = await page.request.get(origin + '/api/public')
    expect(await publicResponse.json()).not.toHaveProperty('archivedEventTotals')
    expect((await page.request.get(origin + '/api/admin/state')).status()).toBe(401)
    await page.setViewportSize({width:320,height:844})
    await page.goto(origin + '/admin.html')
    await page.locator('#admin-password').fill(process.env.ADMIN_PASSWORD)
    await page.getByRole('button',{name:'Войти',exact:true}).click()
    await expect(page.locator('#overview-archive')).toBeVisible()
    await expect(page.locator('#overview-archive-bookings')).toHaveText('3')
    await expect(page.locator('#overview-archive-invitations')).toHaveText('7')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    const response = await page.request.get(origin + '/api/admin/state')
    expect((await response.json()).archivedEventTotals[eventId]).toEqual({reservations:3,invitations:7})
    write.run(eventId,4,9)
    await expect(page.locator('#overview-archive-invitations')).toHaveText('9',{timeout:20000})
    database.prepare('DELETE FROM archived_event_totals WHERE event_id=?').run(eventId)
    await page.reload()
    await expect(page.locator('#admin-logout')).toBeVisible()
    await expect(page.locator('#overview-archive')).toBeHidden()
  } finally {
    database.prepare('DELETE FROM archived_event_totals WHERE event_id=?').run(eventId)
    if(prior) write.run(prior.event_id,prior.reservation_count,prior.invitation_count)
  }
})

test('Политика ресурсов разрешает штатные страницы и предпросмотры', async ({ page }) => {
  const violations = []
  await page.exposeFunction('recordPolicyViolation', violation => { violations.push(violation) })
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', event => {
    void window.recordPolicyViolation(event.effectiveDirective)
  }))
  for (const route of ['/index.html', '/hall.html', '/contacts.html', '/event.html',
    '/privacy.html', '/invitation.html', '/manage-booking.html']) {
    const response = await page.goto(origin + route)
    expect(response.status()).toBe(200)
    expect(response.headers()['content-security-policy']).toContain("script-src 'self';")
    await page.waitForLoadState('load')
  }
  await page.goto(origin + '/admin.html')
  await page.locator('#admin-password').fill(process.env.ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.locator('#admin-logout')).toBeVisible()
  await page.locator('button[data-panel="events"]').click()
  await expect(page.locator('#site-preview-frame')).toBeAttached()
  await expect(page.locator('#ticket-preview-frame')).toBeAttached()
  for (const frame of page.frames()) await frame.waitForLoadState('load')
  expect(page.frames().filter(frame => frame.parentFrame() && frame.url().startsWith(origin))).toHaveLength(2)
  expect(violations).toEqual([])
})

test('Приватные страницы не должны индексироваться', async ({ page }) => {
  for (const path of ['/admin.html', '/invitation.html', '/manage-booking.html']) {
    await page.goto(origin + path)
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /\bnoindex\b/)
  }
})

test('Кабинет сохраняет контакты ВКонтакте и афишу, а сайт скрывает посторонний адрес из старых данных', async ({ context, page }) => {
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const { value, revision } = database.prepare('SELECT value,revision FROM workspace WHERE id=1').get()
  const reset = database.prepare('UPDATE workspace SET value=?, revision=? WHERE id=1')
  const workspace = JSON.parse(value)
  const event = workspace.events[0]
  const poster = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRhcAAAAASUVORK5CYII='
  try {
    await page.goto(origin + '/admin.html')
    await page.locator('#admin-password').fill(process.env.ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await expect(page.locator('#admin-logout')).toBeVisible()
    await page.locator('button[data-panel="events"]').click()
    await expect(page.frameLocator('#site-preview-frame').locator('body')).toHaveClass(/design-preview/)
    await page.locator('button[data-preview="ticket"]').click()
    await expect(page.frameLocator('#ticket-preview-frame').locator('#invitation-content')).toBeVisible()
    const save = () => context.request.put(origin + '/api/admin/workspace', { headers: { Origin: origin }, data: { workspace, revision } })
    event.published.contacts = { venueVk: 'https://example.test/venue' }
    expect((await save()).status()).toBe(400)

    event.published.contacts = { venueVk: 'https://vk.com/club1', ensembleVk: 'https://vk.ru/club2', phone: '+79991234567' }
    const wider = await sharp({ create: { width: 4097, height: 1, channels: 3, background: '#112233' } }).png().toBuffer()
    event.published.theme = { ...event.published.theme, poster: 'data:image/png;base64,' + wider.toString('base64') }
    const tooWide = await save()
    expect(tooWide.status()).toBe(400)
    expect((await tooWide.json()).error).toContain('4096 × 4096')
    event.published.theme.poster = poster
    const result = await save()
    expect(result.status()).toBe(200)
    expect((await result.json()).revision).toBe(revision + 1)

    const contacts = origin + '/contacts.html?event=' + event.id
    await page.goto(contacts)
    await expect(page.locator('#contact-venue-vk-link')).toHaveAttribute('href', 'https://vk.com/club1')
    await expect(page.locator('#contact-ensemble-vk-link')).toHaveAttribute('href', 'https://vk.ru/club2')
    await expect(page.locator('#contact-phone-link')).toHaveAttribute('href', 'tel:+79991234567')
    await page.goto(origin + '/index.html?event=' + event.id)
    await expect(page.locator('.hero-photo')).toHaveCSS('background-image', /data:image\/png/)

    event.published.contacts.venueVk = 'https://example.test/legacy'
    reset.run(JSON.stringify(workspace), revision + 1)
    await page.goto(contacts)
    await expect(page.locator('#contact-venue-vk-link').locator('..')).not.toBeVisible()
    await expect(page.locator('#contact-venue-vk-link')).toHaveAttribute('href', '#')
    await page.goto(origin + '/hall.html?event=' + event.id)
    await expect(page.locator('#hall-venue-vk')).toBeHidden()
    await expect(page.locator('#hall-venue-vk')).toHaveAttribute('href', '#')
    await expect(page.locator('#hall-ensemble-vk')).toHaveAttribute('href', 'https://vk.ru/club2')
  } finally { reset.run(value, revision) }
})

test('При конфликте между вкладками можно скопировать черновик, не перезаписывая новую версию', async ({ context, page }) => {
  const { value, revision } = database.prepare('SELECT value,revision FROM workspace WHERE id=1').get()
  const reset = database.prepare('UPDATE workspace SET value=?, revision=? WHERE id=1')
  const second = await context.newPage()
  const admin = origin + '/admin.html'
  const title = '#event-form [name=title]'
  const description = '#event-form [name=description]'
  const save = page => page.getByRole('button', { name: 'Сохранить черновик', exact: true })
  try {
    await page.goto(admin)
    await page.locator('#admin-password').fill(process.env.ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await expect(page.locator('#admin-logout')).toBeVisible()
    await second.goto(admin)
    await expect(second.locator('#admin-logout')).toBeVisible()
    for (const tab of [page, second]) await tab.locator('button[data-panel=events]').click()
    await second.locator(title).fill('Событие из второй вкладки')
    await second.locator(description).fill('Описание, которое надо перенести.')
    await page.locator(title).fill('Событие из первой вкладки')
    const firstSave = page.waitForResponse(response => response.url().endsWith('/api/admin/workspace') && response.request().method() === 'PUT')
    await save(page).click()
    expect((await firstSave).status()).toBe(200)
    await save(second).click()
    const dialog = second.getByRole('dialog', { name: 'В другой вкладке уже сохранили изменения' })
    await expect(dialog).toBeVisible()
    const text = dialog.getByLabel('Текст вашего черновика')
    await expect(text).toHaveValue(/Событие из второй вкладки[\s\S]*Описание, которое надо перенести/)
    await dialog.getByRole('button', { name: 'Выделить текст' }).click()
    expect(await text.evaluate(el => el.selectionEnd - el.selectionStart)).toBeGreaterThan(30)
    await dialog.getByRole('button', { name: 'Вернуться к черновику' }).click()
    await expect(second.locator(description)).toHaveValue('Описание, которое надо перенести.')
    const actual = database.prepare('SELECT value,revision FROM workspace WHERE id=1').get()
    expect(actual.revision).toBe(revision + 1)
    expect(JSON.parse(actual.value).events[0].title).toBe('Событие из первой вкладки')
  } finally { await second.close(); reset.run(value, revision) }
})

test('Стрелки проводят по местам, а форма и обновление занятости возвращают фокус на схему', async ({ page }) => {
  const seat = id => page.locator('button[data-seat="' + id + '"]')
  const insert = database.prepare('INSERT INTO blocks(event_id,seat_id,value) VALUES (?,?,?)')
  const remove = database.prepare('DELETE FROM blocks WHERE event_id=? AND seat_id=?')
  insert.run(eventId, 'P-1-2', JSON.stringify({ id: 'P-1-2' }))
  try {
    await page.goto(origin + '/hall.html?event=' + eventId)
    await expect(seat('P-1-2')).toBeDisabled()
    await expect(page.getByRole('group', {name:'Места на схеме'}))
      .toHaveAccessibleDescription(/стрелки.*Пробел или Enter/)
    await page.locator('#zoom-in').click()
    await expect(page.locator('#seat-keyboard-help')).toContainText('стрелки')
    await expect(page.locator('#seat-pan-help')).toContainText('Прокрутите')
    await expect(page.locator('#seat-plan button[tabindex="0"]')).toHaveCount(1)
    await page.locator('#zoom-in').focus()
    await page.keyboard.press('Tab')
    await expect(seat('P-1-1')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(seat('P-1-3')).toBeFocused()
    await expect(seat('P-1-3')).toHaveCSS('outline-style', 'solid')
    await page.keyboard.press('ArrowDown')
    await expect(seat('P-2-3')).toBeFocused()
    await page.keyboard.press('End')
    await expect(seat('P-2-6')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(seat('P-2-1')).toBeFocused()
    await page.keyboard.press('Space')
    await expect(seat('P-2-1')).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Enter')
    await expect(seat('P-2-1')).toHaveAttribute('aria-pressed', 'false')
    await page.keyboard.press('Space')
    await expect(page.locator('#cart-count')).toHaveRole('status')
    await expect(page.locator('#cart-count')).toHaveText('Выбрано 1 из 4 мест')
    expect(await seat('P-2-1').ariaSnapshot()).toMatch(/button .+ряд 2.+место 1.+pressed/)
    await page.locator('#cart-count').evaluate(element => {
      window.cartStatusWrites = 0
      new MutationObserver(records => { window.cartStatusWrites += records.length })
        .observe(element, { childList: true, characterData: true, subtree: true })
    })
    await page.setViewportSize({ width: 700, height: 900 })
    await expect(page.locator('#cart')).toHaveClass(/mobile-cart/)
    await page.setViewportSize({ width: 1366, height: 900 })
    await expect(page.locator('#cart')).not.toHaveClass(/mobile-cart/)
    expect(await page.evaluate(() => window.cartStatusWrites)).toBe(0)
    await seat('P-2-1').focus()
    await page.keyboard.press('Tab')
    await expect(page.locator('#seat-plan button:focus')).toHaveCount(0)
    await page.locator('#checkout').press('Enter')
    await expect(page.locator('#guest-last-name')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(seat('P-2-1')).toBeFocused()
    insert.run(eventId, 'P-2-1', JSON.stringify({ id: 'P-2-1' }))
    await page.evaluate(() => dispatchEvent(new Event('focus')))
    await expect(seat('P-2-1')).toBeDisabled()
    await expect(seat('P-2-2')).toBeFocused()
    await expect(page.locator('#toast')).toContainText('место больше недоступно и снято с выбора')
    await expect(page.locator('#cart-count')).toHaveText('Выбрано 0 из 4 мест')
    expect(await page.evaluate(() => window.cartStatusWrites)).toBe(1)
    await expect(page.locator('#seat-plan button[tabindex="0"]')).toHaveCount(1)
  } finally { remove.run(eventId, 'P-1-2'); remove.run(eventId, 'P-2-1') }
})

test('Неизменившаяся занятость не перезаписывает атрибуты мест', async ({ page }) => {
  await page.goto(origin + '/hall.html?event=' + eventId)
  await expect(page.locator('button[data-seat=P-1-1]')).toBeEnabled()
  const check = await page.evaluate(() => new Promise(resolve => {
    const observer = new MutationObserver(() => {})
    observer.observe(document.querySelector('#seat-plan'), { attributes: true, subtree: true })
    const timer = setTimeout(() => { observer.disconnect(); resolve({ updated: false }) }, 5000)
    addEventListener('kruzheva:data-updated', () => {
      clearTimeout(timer)
      const changes = observer.takeRecords().filter(change => change.target.matches('button.seat')).length
      observer.disconnect()
      resolve({ updated: true, changes })
    }, { once: true })
    dispatchEvent(new Event('focus'))
  }))
  expect(check).toEqual({ updated: true, changes: 0 })
})

test('Схема объединяет фоновые обновления и не применяет запоздалый снимок', async ({ page }) => {
  const match = '**/api/public/seats?*'
  let requests = 0
  let letOldResponseGo
  let oldSnapshotArrived
  const gate = new Promise(resolve => { letOldResponseGo = resolve })
  const captured = new Promise(resolve => { oldSnapshotArrived = resolve })
  await page.route(match, async route => {
    requests++
    if (requests !== 1) return route.continue()
    const original = await route.fetch()
    const stale = await original.json()
    stale.blocks = [{ id: 'P-1-1', section: 'Партер', row: '1', number: 1 }]
    oldSnapshotArrived()
    await gate
    await route.fulfill({ json: stale })
  })
  try {
    await page.goto(origin + '/hall.html?event=' + eventId)
    await captured
    await page.evaluate(() => {
      for (let i=0;i<5;i++) dispatchEvent(new Event('focus'))
    })
    expect(requests).toBe(1)
    await page.evaluate(async eventId => {
      const { j: refresh } = await import('/assets/demo-events-flow-v3.js')
      await refresh(eventId)
    }, eventId)
    expect(requests).toBe(2)
    const oldResponse = page.waitForResponse(response => response.url().includes('/api/public/seats?'))
    letOldResponseGo()
    await oldResponse
    const focus = hidden => page.evaluate(hidden => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
      document.dispatchEvent(new Event('visibilitychange'))
      dispatchEvent(new Event('focus'))
    }, hidden)
    await focus(true)
    await expect(page.locator('button[data-seat=P-1-1]')).toBeEnabled()
    expect(requests).toBe(2)
    await expect.poll(async () => {
      await focus(false)
      return requests
    }).toBe(3)
  } finally { letOldResponseGo() }
})

test('Первый ответ схемы включает занятость только открытого опубликованного события', async ({ context, page }) => {
  const { value, revision } = database.prepare('SELECT value,revision FROM workspace WHERE id=1').get()
  const save = database.prepare('UPDATE workspace SET value=?, revision=? WHERE id=1')
  const insert = database.prepare('INSERT INTO blocks(event_id,seat_id,value) VALUES (?,?,?)')
  const remove = database.prepare('DELETE FROM blocks WHERE event_id=? AND seat_id=?')
  const secondId = 'snapshot-other'
  const draftId = 'snapshot-draft'
  const workspace = JSON.parse(value)
  const first = workspace.events[0]
  workspace.events.push(
    { ...first, id: secondId, published: { ...first.published, id: secondId } },
    { ...first, id: draftId, published: null },
  )
  const block = id => JSON.stringify({ id, section: 'Партер', row: '1', number: Number(id.at(-1)) })
  save.run(JSON.stringify(workspace), revision)
  const seeded = [[eventId, 'P-1-2'], [secondId, 'P-1-3'], [draftId, 'P-1-4']]
  for (const [id, seat] of seeded) insert.run(id, seat, block(seat))
  try {
    const snapshot = async query => {
      const result = await context.request.get(origin + '/api/public' + query)
      expect(result.ok()).toBe(true)
      return result.json()
    }
    const full = await snapshot('')
    const home = await snapshot('?occupancy=hall')
    const scoped = await snapshot('?occupancy=hall&event=' + secondId)
    const hidden = await snapshot('?occupancy=hall&event=' + draftId)
    expect(Object.keys(full.blocks).sort()).toEqual([eventId, secondId].sort())
    expect(Object.keys(home.blocks)).toEqual([eventId])
    expect(Object.keys(scoped.blocks)).toEqual([secondId])
    expect(hidden.blocks).toEqual({})
    expect(hidden.reservations).toEqual({})
    expect(scoped.workspace.events.map(event => event.id)).toEqual([eventId, secondId])

    const request = page.waitForRequest(req => {
      const url = new URL(req.url())
      return url.pathname === '/api/public' && url.searchParams.get('occupancy') === 'hall' && url.searchParams.get('event') === secondId
    })
    await page.goto(origin + '/hall.html?event=' + secondId)
    await request
    await expect(page.locator('button[data-seat=P-1-3]')).toBeDisabled()
    await expect(page.locator('button[data-seat=P-1-2]')).toBeEnabled()
  } finally { for (const [id, seat] of seeded) remove.run(id, seat); save.run(value, revision) }
})

test('Новый серверный отсчёт на схеме не прибавляет время с открытия вкладки', async ({ page }) => {
  await page.addInitScript(() => {
    const clock = performance.now.bind(performance)
    window.fixtureElapsed = 0
    performance.now = () => clock() + window.fixtureElapsed
  })
  let imminent = false
  await page.route('**/api/public/seats?*', async route => {
    if (!imminent) return route.continue()
    const upstream = await route.fetch()
    const next = await upstream.json()
    const now = Date.now()
    next.timing = { evaluatedAt: now, startsAt: now + 60_000, endsAt: now + 120_000, bookingClosed: false }
    await route.fulfill({ json: next })
  })
  await page.goto(origin + '/hall.html?event=' + eventId)
  const seat = page.locator('button[data-seat=P-1-1]')
  await expect(seat).toBeEnabled()
  await seat.click()
  await expect(page.locator('#checkout')).toBeEnabled()
  imminent = true
  await page.evaluate(async eventId => {
    window.fixtureElapsed = 180_000
    const { j: refresh } = await import('/assets/demo-events-flow-v3.js')
    await refresh(eventId)
  }, eventId)
  await expect(page.locator('#hall-title')).toHaveText('Выберите места')
  await expect(page.locator('#checkout')).toBeEnabled()
})

test('Зритель оформляет и открывает приглашение только клавиатурой', { tag: '@cross-browser' }, async ({ browserName, context, page }) => {
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const recipient = 'keyboard-checkout@example.test'
  const hall = origin + '/hall.html?event=' + eventId
  const cdp = browserName === 'chromium' ? await context.newCDPSession(page) : null
  const semantics = async (selector, role, name) => {
    if (cdp) {
      const { root } = await cdp.send('DOM.getDocument')
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector })
      const { nodes: [node] } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })
      expect(node.ignored).toBe(false)
      expect(node.role.value).toBe(role)
      expect(node.name.value).toMatch(name)
      return Object.fromEntries((node.properties || []).map(field => [field.name, field.value.value]))
    }
    const element = page.locator(selector)
    await expect(element).toHaveRole(role === 'image' ? 'img' : role)
    await expect(element).toHaveAccessibleName(name)
    return element.evaluate(node => ({focused:document.activeElement===node, pressed:node.getAttribute('aria-pressed'), required:node.required===true || node.getAttribute('aria-required')==='true'}))
  }
  const seat = id => page.locator('button[data-seat="' + id + '"]')
  const tabTo = async (target, max = 24) => {
    await expect(target).toBeVisible()
    for (let attempt = 0; attempt < max; attempt++) {
      if (await target.evaluate(el => el === document.activeElement)) return
      await page.keyboard.press('Tab')
    }
    await expect(target).toBeFocused({ timeout: 500 })
  }
  const type = async (label, value) => {
    const input = page.locator('#guest-form').getByLabel(label, { exact: true })
    await tabTo(input)
    await page.keyboard.insertText(value)
    await expect(input).toHaveValue(value)
  }

  await page.goto(hall)
  await tabTo(page.locator('#seat-plan button[tabindex="0"]'))
  await expect(seat('P-1-1')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(seat('P-3-1')).toBeFocused()
  const seatSelector = 'button[data-seat="P-3-1"]'
  expect((await semantics(seatSelector, 'button', /Партер.*ряд 3.*место 1/i)).focused).toBe(true)
  await page.keyboard.press('Space')
  expect((await semantics(seatSelector, 'button', /Партер.*ряд 3.*место 1/i)).pressed).toBe('true')
  await expect(page.locator('#cart-count')).toContainText('Выбрано 1')
  await tabTo(page.locator('#checkout'))
  await page.keyboard.press('Enter')
  const firstFormReady = delay(1250)
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(seat('P-3-1')).toBeFocused()
  await firstFormReady

  await tabTo(page.locator('#checkout'))
  await page.keyboard.press('Enter')
  const secondFormReady = delay(1250)
  await expect(page.getByRole('dialog')).toBeVisible()
  await type('Фамилия', 'Тестова')
  await type('Имя', 'Анна')
  await type('Номер телефона', '+7 (900) 123-45-67')
  expect((await semantics('#guest-phone', 'textbox', /^Номер телефона$/)).required).toBe(true)
  await type('Электронная почта', recipient)
  await tabTo(page.locator('#guest-consent'))
  await page.keyboard.press('Space')
  await expect(page.locator('#guest-consent')).toBeChecked()
  await tabTo(page.getByRole('button', { name: 'Получить код', exact: true }))
  await secondFormReady
  await page.keyboard.press('Enter')

  const code = page.getByRole('textbox', { name: 'Код из письма', exact: true })
  await expect(page.getByRole('heading', { name: 'Введите код из письма', exact: true })).toBeFocused()
  await tabTo(code)
  expect((await semantics('#ticket-verification-code', 'textbox', /^Код из письма$/)).focused).toBe(true)
  const pin = mail.codes.find(item => item.email === recipient)?.code
  expect(pin).toMatch(/^\d{6}$/)
  expect(mail.tickets.some(item => item.email === recipient)).toBe(false)
  await page.keyboard.insertText(pin)
  await page.keyboard.press('Enter')
  await expect(page.locator('#ticket-heading')).toBeFocused()
  await semantics('#ticket-heading', 'heading', /Приглашение оформлено/)
  await expect(page.locator('#seat-invitation-list > li')).toHaveCount(1)
  const open = page.getByRole('button', { name: /^Открыть приглашение: / })
  await tabTo(open)
  await page.keyboard.press('Enter')
  await expect(page.locator('#invitation-qr')).toBeVisible()
  await expect(page.locator('#invitation-guest')).toHaveText('Тестова Анна')
  await expect(page.locator('#invitation-title')).toBeFocused({ timeout: 2000 })
  expect((await semantics('#invitation-title', 'heading', /Проверочный концерт/)).focused).toBe(true)
  await semantics('#invitation-qr', 'image', /^QR-код приглашения$/)
  await expect(page.locator('#invitation-code')).toHaveText(/^№ [A-F0-9]+-1$/)
  await expect(page.getByText('Покажите приглашение на входе с экрана телефона или в распечатанном виде.', {exact:true})).toBeVisible()
})

test('Схема объясняет лимит четырёх мест за одно оформление', { tag: '@cross-browser' }, async ({ page }) => {
  await page.goto(origin + '/hall.html?event=' + eventId)
  await expect(page.getByText('Можно выбрать до четырёх мест за один раз.', { exact: true })).toBeVisible()
  const available = page.locator('#seat-plan button.seat:not([disabled])')
  await expect(available.nth(4)).toBeEnabled()
  for (let index = 0; index < 5; index++) await available.nth(index).click()
  await expect(page.locator('#seat-plan button.chosen')).toHaveCount(4)
  await expect(page.locator('#cart-count')).toHaveText('Выбрано 4 из 4 мест')
  const warning = page.locator('#toast')
  await expect(warning).toHaveClass(/\bvisible\b/)
  await expect(warning.locator('.system-message-title')).toHaveText('Можно выбрать до четырёх мест за один раз')
})

test('QR оставшегося места совпадает после частичной отмены и восстановления', async ({ context, page }) => {
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const recipient = 'qr-after-cancellation@example.test'
  const seatIds = ['P-3-4', 'P-3-5']
  const post = (path, data, method = 'POST') => context.request.fetch(origin + path, {
    method, data, headers: { Origin: origin },
  })
  const workspace = JSON.parse(database.prepare('SELECT value FROM workspace WHERE id=1').get().value)
  const venue = workspace.events.find(event => event.id === eventId).published.venue
  const layout = JSON.stringify([venue.id, venue.sections.map(section =>
    [section.key, section.name, section.rowLayout || [section.rows, section.width, section.aisle]])])
  const ticket = { id: 'stable-seat-fixture', email: recipient, emailVerificationToken: 'b'.repeat(64),
    lastName: 'Тестова', firstName: 'Анна', middleName: '', phone: '+79001234567',
    places: seatIds.map(id => ({ id })) }
  const order = await post('/api/bookings', { eventId, layout, ticket, consent: true, consentVersion: '1.0' })
  expect((await order.json()).result).toBe('pending')
  const mailCode = () => mail.codes.findLast(entry => entry.email === recipient)?.code
  expect(mailCode()).toMatch(/^\d{6}$/)
  const confirmation = await post('/api/bookings/checkout', { id: ticket.id, token: ticket.emailVerificationToken,
    action: 'confirm', code: mailCode() })
  expect((await confirmation.json()).result).toBe('saved')
  await expect.poll(() => mail.tickets.find(entry => entry.email === recipient)?.entries.length).toBe(2)
  const entries = mail.tickets.find(entry => entry.email === recipient).entries
  const [removed, remaining] = entries
  const number = page.locator('#invitation-code')
  const qr = page.locator('#invitation-qr')
  await page.goto(remaining.link)
  await expect(qr).toBeVisible()
  await expect(number).toHaveText('№ ' + remaining.record.id)
  const originalImage = await qr.evaluate(canvas => canvas.toDataURL())

  const cancellation = await post('/api/bookings/manage', { token: remaining.manageToken, seats: [seatIds[0]] }, 'DELETE')
  expect(cancellation.ok()).toBe(true)
  expect((await cancellation.json()).cancelled.map(place => place.id)).toEqual([seatIds[0]])
  expect((await post('/api/tickets/claim', { token: removed.token })).status()).toBe(404)
  const login = await post('/api/login', { password: 'test-01-local-fixture' })
  expect(login.ok()).toBe(true)
  const entryList = await context.request.get(origin + '/api/admin/entry-list?event=' + eventId)
  expect(entryList.ok()).toBe(true)
  const text = await entryList.text()
  expect(text).toContain('"' + remaining.record.id + '";"Партер";"3";"5"')
  expect(text).not.toContain('"' + removed.record.id + '"')

  // Simulate recovery on an empty browser, not a local copy with the original number.
  await page.evaluate(() => localStorage.clear())
  const priorCodeCount = mail.codes.filter(entry => entry.email === recipient).length
  await page.goto(origin + '/hall.html?event=' + eventId)
  await page.locator('#open-saved-tickets').click()
  await page.locator('#recover-email').fill(recipient)
  await page.locator('#recover-ticket-form button[type=submit]').click()
  const code = page.getByRole('textbox', { name: 'Код из письма', exact: true })
  await expect(code).toBeVisible()
  expect(mail.codes.filter(entry => entry.email === recipient).length).toBe(priorCodeCount + 1)
  await code.fill(mailCode())
  await page.getByRole('button', { name: 'Подтвердить электронную почту', exact: true }).click()
  const results = page.locator('#saved-tickets-list')
  await expect(results.locator('.saved-ticket')).toHaveCount(1)
  await expect(results).toContainText('место 5')
  await expect(results).not.toContainText('место 4')
  await results.getByRole('button', { name: 'Открыть приглашение', exact: true }).click()
  await expect(qr).toBeVisible()
  await expect(number).toHaveText('№ ' + remaining.record.id)
  expect((await qr.evaluate(canvas => canvas.toDataURL())) === originalImage).toBe(true)
})

test('организатор скачивает свежий список на вход по выбранному концерту без контактов', { tag: '@cross-browser' }, async ({ browser, browserName, context, page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const seed = database.prepare('INSERT INTO reservations (id,event_id,value) VALUES (?,?,?)')
  const drop = database.prepare('DELETE FROM reservations WHERE id=?')
  const getWorkspace = database.prepare('SELECT value FROM workspace WHERE id=1')
  const setWorkspace = database.prepare('UPDATE workspace SET value=? WHERE id=1')
  const previous = getWorkspace.get().value
  const workspace = JSON.parse(previous)
  const secondId = 'entry-list-other-event'
  const original = workspace.events.find(event => event.id === eventId)
  workspace.events.push({ ...original, id: secondId,
    published: { ...original.published, id: secondId, title: 'Другой концерт для списка' } })
  const place = number => ({ id: 'P-2-' + number, section: 'Партер · ряды 1–7', row: 2, number })
  const online = 'entry-online-test', manual = 'entry-manual-test', other = 'entry-other-test'
  try {
    setWorkspace.run(JSON.stringify(workspace))
    seed.run(online, eventId, JSON.stringify({
      id: online, guest: 'Синтетическое Имя', phone: '+79001234567', email: 'entry-list@example.test',
      token: 'fixture-secret', seatOrdinals: { 'P-2-1': 2, 'P-2-2': 4 }, places: [place(1), place(2)],
    }))
    seed.run(manual, eventId, JSON.stringify({ id: manual, guest: 'Ручное Приглашение', places: [place(3)] }))
    seed.run(other, secondId, JSON.stringify({ id: other, guest: 'Другое Событие', places: [place(4)] }))
    const path = origin + '/api/admin/entry-list?event='
    expect((await request.get(path + eventId)).status()).toBe(401)
    const login = await context.request.post(origin + '/api/login', {
      data: { password: 'test-01-local-fixture' }, headers: { Origin: origin },
    })
    expect(login.ok()).toBe(true)
    expect((await context.request.get(path + 'missing')).status()).toBe(404)
    const guest = await browser.newContext()
    try {
      const guestPage = await guest.newPage()
      await guestPage.goto(origin + '/admin-entry-print.html?event=' + eventId)
      await expect(guestPage.getByRole('status')).toHaveText('Снова войдите в кабинет организатора.')
      await expect(guestPage.getByRole('table')).toBeHidden()
      await expect(guestPage.getByRole('button', { name: 'Распечатать' })).toBeDisabled()
    } finally { await guest.close() }
    const full = await context.request.get(path + eventId)
    expect(full.headers()['cache-control']).toBe('no-store')
    expect(await full.text()).toContain('"entry-online-test-2";"Партер";"2";"1"')
    // The deployed API may still use the full section name until its next update.
    await context.route('**/api/admin/entry-list?event=*', async route => {
      const response = await route.fetch()
      const body = (await response.text()).replaceAll('"Партер"', '"Партер · ряды 1–7"')
      await route.fulfill({ status: response.status(), contentType: response.headers()['content-type'], body })
    })
    await page.goto(origin + '/admin.html')
    await page.getByRole('button', { name: 'Приглашения', exact: true }).click()
    await page.locator('#reservation-event').selectOption(eventId)
    const exportStarted = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Экспорт приглашений', exact: true }).click()
    const reservationCsv = await readFile(await (await exportStarted).path(), 'utf8')
    expect(reservationCsv).toContain('"entry-online-test";"Партер";"2";"2"')
    expect(reservationCsv).not.toContain('Партер · ряды 1–7')
    await page.locator('#reservation-search').fill('нет совпадений')
    const entry = page.getByRole('region', { name: 'Список для входа' })
    await expect(entry.getByText('Только номера приглашений и места.')).toBeVisible()
    const print = entry.getByRole('link', { name: 'Открыть для печати', exact: true })
    const button = entry.getByRole('button', { name: 'Скачать таблицу', exact: true })
    for (const width of [320, 390, 1366]) {
      await page.setViewportSize({ width, height: 844 })
      const frame = await entry.boundingBox()
      const filters = await page.locator("#panel-reservations > .reservation-toolbar").boundingBox()
      expect(frame.y - (filters.y + filters.height)).toBeGreaterThanOrEqual(15.99)
      for (const action of [print, button]) {
        const bounds = await action.boundingBox()
        // Firefox geometry can be a fractional pixel short of the computed size.
        expect(bounds.height).toBeGreaterThanOrEqual(43.99)
        expect(bounds.x).toBeGreaterThanOrEqual(frame.x)
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(frame.x + frame.width + 1)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    const fetchCsv = async () => {
      const fetched = page.waitForEvent('download')
      await button.click()
      const download = await fetched
      expect(download.suggestedFilename()).toMatch(/^Вход-.*\.csv$/)
      return readFile(await download.path(), 'utf8')
    }
    const change = database.prepare('UPDATE reservations SET value=? WHERE id=?')
    const booking = JSON.parse(database.prepare('SELECT value FROM reservations WHERE id=?').get(online).value)
    change.run(JSON.stringify({ ...booking, places: [place(2)] }), online)
    const csv = await fetchCsv()
    expect(csv).toContain('"Номер приглашения";"Сектор";"Ряд";"Место"')
    expect(csv).toContain('"entry-online-test-4";"Партер";"2";"2"')
    expect(csv).toContain('"entry-manual-test";"Партер";"2";"3"')
    expect(csv).not.toMatch(/entry-online-test-2|entry-other-test|Синтетическое|Ручное|@|79001234567|fixture-secret/)
    const printOpened = page.waitForEvent('popup')
    await print.click()
    const printPage = await printOpened
    try {
      await printPage.setViewportSize({ width: 390, height: 844 })
      const table = printPage.getByRole('table', { name: 'Действующие приглашения' })
      await expect(table).toBeVisible()
      await expect(table.locator('tbody tr')).toHaveCount(csv.trim().split('\r\n').length - 1)
      await expect(table).toContainText('Проверочный концерт')
      await expect(table).toContainText('entry-online-test-4')
      await expect(table).toContainText('entry-manual-test')
      await expect(table.getByRole('cell', { name: 'Партер', exact: true }).first()).toBeVisible()
      await expect(table).not.toContainText('Партер · ряды 1–7')
      await expect(table).not.toContainText(/entry-online-test-2|entry-other-test|Синтетическое Имя|Ручное Приглашение|@|79001234567/)
      await expect(table.getByRole('columnheader', { name: 'Номер приглашения', exact: true })).toBeVisible()
      await expect(printPage.getByRole('button', { name: 'Распечатать' })).toBeEnabled()
      expect(await printPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await printPage.emulateMedia({ media: 'print' })
      expect(await table.locator('thead').evaluate(node => getComputedStyle(node).display)).toBe('table-header-group')
      if (browserName === 'chromium') {
        const pdf = await printPage.pdf({ preferCSSPageSize: true })
        expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
      }
    } finally { await printPage.close() }
    await page.locator('#reservation-event').selectOption(secondId)
    expect((await fetchCsv()).trim().split('\r\n').slice(1)).toEqual(['"entry-other-test";"Партер";"2";"4"'])
    // A block or a pending hold is not a reservation. An empty event still exports the column names.
    drop.run(other)
    const empty = await fetchCsv()
    expect(empty.trim()).toBe('"Номер приглашения";"Сектор";"Ряд";"Место"')
  } finally {
    for (const id of [online, manual, other]) drop.run(id)
    setWorkspace.run(previous)
  }
})

test('обновление занятости не сбрасывает фокус в управлении местами', async ({ context, page }) => {
  await page.addInitScript(() => {
    const interval = window.setInterval.bind(window)
    window.setInterval = (callback, ms, ...args) => interval(callback, ms === 15000 ? 400 : ms, ...args)
  })
  const post = (path, data, method = 'POST') => context.request.fetch(origin + path, {
    method, data, headers: { Origin: origin },
  })
  const id = 'managed-focus-fixture'
  const seatId = 'P-2-2'
  const tick = () => page.waitForResponse(response => response.url().endsWith('/api/admin/occupancy') && response.ok())
  try {
    expect((await post('/api/login', { password: 'test-01-local-fixture' })).ok()).toBe(true)
    await page.goto(origin + '/admin.html')
    await page.getByRole('button', { name: 'Приглашения', exact: true }).click()
    await page.locator('#reservation-event').selectOption(eventId)
    await page.locator('.seat-blocking summary').click()
    await page.locator('#block-section').selectOption('P')
    await page.locator('#block-row').selectOption('2')
    const seat = page.locator('#block-seats [data-seat="' + seatId + '"]')
    await seat.focus()
    await seat.press('Space')
    await expect(seat).toHaveAttribute('aria-pressed', 'true')
    await tick()
    expect(await seat.evaluate(node => node === document.activeElement)).toBe(true)

    const workspace = JSON.parse(database.prepare('SELECT value FROM workspace WHERE id=1').get().value)
    const venue = workspace.events.find(event => event.id === eventId).published.venue
    const layout = JSON.stringify([venue.id, venue.sections.map(section =>
      [section.key, section.name, section.rowLayout || [section.rows, section.width, section.aisle]])])
    const booking = await post('/api/bookings', { eventId, layout,
      ticket: { id, guest: 'Проверочный Гость', places: [{ id: seatId }] } })
    expect((await booking.json()).result).toBe('saved')
    await expect(seat).toHaveAttribute('data-state', 'taken')
    await expect(seat).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('#block-seats [data-seat="P-2-3"]')).toBeFocused()
    const cancellation = await post('/api/admin/bookings', { eventId, reservationId: id }, 'DELETE')
    expect(cancellation.ok()).toBe(true)
    await expect(seat).toHaveAttribute('data-state', 'free')
    await expect(page.locator('#block-seats [data-seat="P-2-3"]')).toBeFocused()
  } finally {
    database.prepare('DELETE FROM reservations WHERE id=?').run(id)
  }
})
test('Заголовок на главной и в предпросмотре сохраняет один цвет', { tag: '@cross-browser' }, async ({ context, page }) => {
  const change = database.prepare('UPDATE workspace SET value=? WHERE id=1')
  const previous = database.prepare('SELECT value FROM workspace WHERE id=1').get().value
  const workspace = JSON.parse(previous)
  const event = workspace.events.find(event => event.id === eventId)
  const theme = { ...event.published.theme, headline: 'Кружева', accent: '#e5c47b', font: 'marck', headlineSize: 110 }
  event.theme = theme
  event.published.theme = theme
  workspace.activeEventId = eventId
  const publicPage = await context.newPage()
  const checkTitle = async locator => {
    await expect(locator).toHaveText('Кружева')
    await expect(locator).toHaveAttribute('data-font-ready', '')
    await expect(locator).toHaveCSS('color', 'rgb(229, 196, 123)')
    await expect(locator).toHaveCSS('text-shadow', 'none')
    const gradient = await locator.evaluate(node => getComputedStyle(node).backgroundImage)
    expect(gradient).toMatch(/^linear-gradient/)
    return gradient
  }
  try {
    change.run(JSON.stringify(workspace))
    await publicPage.setViewportSize({ width: 1360, height: 768 })
    await publicPage.goto(origin + '/index.html')
    const publicTitle = publicPage.locator('.hero-title')
    const desktopGradient = await checkTitle(publicTitle)

    await page.setViewportSize({ width: 1360, height: 768 })
    await page.goto(origin + '/admin.html')
    await page.locator('#admin-password').fill(process.env.ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await page.locator('button[data-panel=events]').click()
    const previewTitle = page.frameLocator('#site-preview-frame').locator('.hero-title')
    await expect(previewTitle).toBeVisible()
    expect(await previewTitle.evaluate(() => innerWidth)).toBeLessThanOrEqual(760)
    expect(await checkTitle(previewTitle)).toBe(desktopGradient)
    await page.locator('button[data-device=phone]').click()
    expect(await checkTitle(previewTitle)).toBe(desktopGradient)

    await publicPage.setViewportSize({ width: 390, height: 844 })
    expect(await checkTitle(publicTitle)).toBe(desktopGradient)
    await expect(publicPage.locator('.hero-subtitle')).not.toHaveCSS('text-shadow', 'none')
  } finally {
    await publicPage.close()
    change.run(previous)
  }
})

 test('Все документы читаемы на узких и широких экранах', async ({page}) => {
  for (const width of [320,390,1280]) {
    await page.setViewportSize({width,height:900})
    for (const slug of ['privacy','consent','consent-support','organizer-privacy','organizer-consent']) {
      await page.goto(origin+'/'+slug+'.html')
      await expect(page.locator('.legal-document h1')).toBeVisible()
      await expect(page.locator('.legal-revision')).toBeHidden()
      expect(await page.evaluate(()=>document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
      await expect(page.locator('.legal-related a[href="/'+slug+'"]')).toHaveCount(0)
      if (['privacy','consent','consent-support'].includes(slug)) {
        await expect(page.locator('.legal-toc')).toBeVisible()
        await page.locator('.legal-toc a').first().click()
        await expect(page.locator('#section-1')).toBeVisible()
      }
    }
  }
})
