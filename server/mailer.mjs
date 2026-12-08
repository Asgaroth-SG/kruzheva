import nodemailer from 'nodemailer'
import QRCode from 'qrcode'
import sharp from 'sharp'
import { create as readFont } from 'fontkit'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { MailCompositionError } from './logger.mjs'
import { normalizeMailbox } from './mailbox.mjs'

const host = process.env.SMTP_HOST?.trim()
const tlsServername = process.env.SMTP_TLS_SERVERNAME?.trim() || host
const fromEmail = process.env.SMTP_FROM_EMAIL?.trim()
const fromName = process.env.SMTP_FROM_NAME?.trim()
const user = process.env.SMTP_USER?.trim()
const pass = process.env.SMTP_PASSWORD
const port = Number(process.env.SMTP_PORT || 465)
const secure = process.env.SMTP_SECURE?.trim().toLowerCase() === 'true'
export const mailEnabled = process.env.SMTP_ENABLED?.trim().toLowerCase() === 'true'
if (mailEnabled && (!host || !fromEmail || !fromName || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535 || (port === 465 && !secure))) {
  throw Object.assign(new Error('Set SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD, SMTP_FROM_EMAIL and SMTP_FROM_NAME in .env'), { code: 'APP_CONFIGURATION' })
}

const transport = mailEnabled ? nodemailer.createTransport({
  host, port, secure, requireTLS: !secure,
  auth: { user, pass }, logger: false, debug: false,
  tls: { servername: tlsServername, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
  connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
}) : null

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
function seatSection(section) {
  return section.replace(/\s*·\s*ряды\s+\d+\s*[-–—]\s*\d+\s*$/iu, '')
}
function seatLocation({ section, row }) {
  return `${seatSection(section)} · Ряд ${row}`
}
function dateLabel(event, includeYear = false) {
  const date = new Date(event.date + 'T12:00:00Z')
  if (!Number.isFinite(date.getTime())) return 'Дата уточняется'
  const label = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: includeYear ? 'numeric' : undefined, timeZone: 'UTC',
  }).format(date).replace(/\sг\.$/u, '')
  return label + (event.time ? ' в ' + event.time : '')
}

const packagedFonts = new URL('./ticket-fonts/', import.meta.url)
const fontDirectory = existsSync(packagedFonts) ? packagedFonts : new URL('../dist/assets/', import.meta.url)
const bundledFonts = new Map()
const titleFontChoices = {
  classic: ['cormorant-garamond', '700'],
  modern: ['manrope', '750'],
  playfair: ['playfair-display', '600'],
  oswald: ['oswald', '600'],
  marck: ['marck-script', '400'],
}

function fontFiles(family, weight) {
  const key = family + weight
  if (!bundledFonts.has(key)) {
    const files = readdirSync(fontDirectory).filter(name =>
      name.startsWith(family + '-') && name.endsWith('.woff2') &&
      (name.includes('-' + weight + '-normal-') || name.includes('-wght-normal-')))
    bundledFonts.set(key, files.map(name => readFont(readFileSync(new URL(name, fontDirectory)))))
  }
  return bundledFonts.get(key)
}

function titleFonts(theme) {
  const classic = fontFiles('cormorant-garamond', '700')
  if (theme?.font === 'custom' && typeof theme.fontData === 'string' && theme.fontData.length <= 2_001_000) {
    const data = /^data:[\w.+/-]*;base64,([A-Za-z0-9+/]+=*)$/i.exec(theme.fontData)
    if (data) {
      try {
        const font = readFont(Buffer.from(data[1], 'base64'))
        font.layout('Кружева')
        return [font, ...classic]
      } catch { /* Use the classic font when the upload cannot be opened. */ }
    }
  }
  const choice = Object.hasOwn(titleFontChoices, theme?.font) && titleFontChoices[theme.font]
  return choice ? [...fontFiles(...choice), ...classic] : classic
}

function shape(text, fonts, size) {
  const runs = []
  for (const character of text) {
    const font = fonts.find(candidate => candidate.hasGlyphForCodePoint(character.codePointAt(0))) || fonts[0]
    const previous = runs.at(-1)
    if (previous?.font === font) previous.text += character
    else runs.push({ font, text: character })
  }
  let width = 0
  const paths = []
  for (const { font, text: value } of runs) {
    const { glyphs, positions } = font.layout(value)
    const scale = size / font.unitsPerEm
    for (const [index, glyph] of glyphs.entries()) {
      const position = positions[index]
      const outline = glyph.path.toSVG()
      if (outline) paths.push(`<path d="${outline}" transform="translate(${width + position.xOffset * scale} ${-position.yOffset * scale}) scale(${scale} ${-scale})"/>`)
      width += position.xAdvance * scale
    }
  }
  return { width, paths }
}

function wrapText(text, fonts, size, width) {
  const lines = []
  let line = ''
  for (const word of String(text ?? '').trim().split(/\s+/)) {
    const next = line ? line + ' ' + word : word
    if (line && shape(next, fonts, size).width > width) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

async function ticketPoster(theme, width, height) {
  if (typeof theme?.poster !== 'string' || theme.poster.length > 22_000_000) return null
  const data = /^data:image\/(?:webp|jpeg|png);base64,([a-z0-9+/]+=*)$/i.exec(theme.poster)
  if (!data) return null
  try {
    const image = sharp(Buffer.from(data[1], 'base64'), { limitInputPixels: 25_000_000 })
    const { width: sourceWidth, height: sourceHeight } = await image.metadata()
    const scale = Math.max(width / sourceWidth, height / sourceHeight)
    const cropWidth = Math.max(1, Math.floor(width / scale))
    const cropHeight = Math.max(1, Math.floor(height / scale))
    const position = Number(theme.photoPosition ?? 60)
    const fraction = Number.isFinite(position) ? Math.max(0, Math.min(100, position)) / 100 : .6
    return await image.extract({
      left: Math.round((sourceWidth - cropWidth) * fraction),
      top: Math.floor((sourceHeight - cropHeight) / 2),
      width: cropWidth,
      height: cropHeight,
    }).resize(width, height, { fit: 'fill' }).png().toBuffer()
  } catch {
    return null
  }
}

async function ticketImage(record, event, title, whenAndWhere, qr, qrSize) {
  const width = 1100
  const textWidth = event.theme?.poster ? 645 : 684
  const theme = event.theme
  const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value) ? value : fallback
  const background = color(theme?.background, '#10152d')
  const accent = color(theme?.accent, '#f0d08a')
  const luminance = hex => hex.slice(1).match(/../g).reduce((sum, channel, index) => {
    const value = Number.parseInt(channel, 16) / 255
    return sum + [.2126, .7152, .0722][index] * (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  }, 0)
  const divider = 770
  // The poster is placed under the details only; the QR stub uses the event color.
  const photoEnabled = typeof theme?.poster === 'string' && theme.poster.length > 0 && theme.poster.length <= 22_000_000
  // Text stays inside the area shaded with at least 75% navy.
  const surface = luminance(photoEnabled ? '#4c4f62' : background)
  const highlight = luminance(accent)
  const text = surface > .179 ? '#000000' : '#ffffff'
  const heading = (Math.max(surface, highlight) + .05) / (Math.min(surface, highlight) + .05) >= 4.5 ? accent : text
  const bodyFonts = fontFiles('manrope', '400')
  let baseline = 62
  const lines = []
  function line(value, size, { fill = text, fonts = bodyFonts, gap = 8, italic = false, bold = false } = {}) {
    for (const row of wrapText(value, fonts, size, textWidth)) {
      const { width, paths } = shape(row, fonts, size)
      const stretch = Math.min(1, textWidth / Math.max(1, width))
      lines.push(`<g fill="${fill}"${bold ? ` stroke="${fill}" stroke-width="1.1" stroke-linejoin="round" vector-effect="non-scaling-stroke"` : ''} transform="translate(43 ${baseline}) scale(${stretch} 1)${italic ? ' skewX(-12)' : ''}">${paths.join('')}</g>`)
      baseline += size + gap
    }
  }
  line('ЭЛЕКТРОННОЕ ПРИГЛАШЕНИЕ', 17, { fill: heading })
  baseline += 45
  line(title, 62, { fill: heading, fonts: titleFonts(theme), italic: theme?.font === 'editorial' })
  baseline -= 25
  line(whenAndWhere, 21)
  line(record.guest, 21)
  lines.push(`<path d="M43 ${baseline + 1}H727" stroke="${text}" stroke-opacity=".28"/>`)
  baseline += 54
  for (const place of record.places) {
    line('Место ' + place.number, 42, { gap: -7, bold: true })
    line(seatLocation(place).replace(' · Ряд ', ' · ряд '), 21, { gap: 19 })
  }
  const height = Math.max(480, baseline + 14)
  const qrTop = Math.floor((height - qrSize - 64) / 2)
  const photo = photoEnabled ? await ticketPoster(theme, divider, height) : null
  if (photoEnabled && !photo) return ticketImage(record, { ...event, theme: { ...theme, poster: undefined } }, title, whenAndWhere, qr, qrSize)
  const stubX = 935
  const stubText = luminance(background) > .179 ? '#000000' : '#ffffff'
  const poster = photo ? `
    <image href="data:image/png;base64,${photo.toString('base64')}" width="${divider}" height="${height}"/>
    <rect width="${divider}" height="${height}" fill="url(#poster-shade)"/>
    <rect width="${divider}" height="${height}" fill="url(#poster-bottom-shade)"/>` : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs>
    <linearGradient id="poster-shade">
      <stop offset=".27" stop-color="#10152d"/>
      <stop offset=".41" stop-color="#10152d" stop-opacity=".95"/>
      <stop offset=".64" stop-color="#10152d" stop-opacity=".83"/>
      <stop offset=".9" stop-color="#10152d" stop-opacity=".75"/>
      <stop offset="1" stop-color="#10152d" stop-opacity=".42"/>
    </linearGradient>
    <linearGradient id="poster-bottom-shade" x2="0%" y2="100%">
      <stop offset=".65" stop-color="#10152d" stop-opacity="0"/>
      <stop offset="1" stop-color="#10152d" stop-opacity=".61"/>
    </linearGradient>
    <mask id="ticket"><rect x="1" y="1" width="1098" height="${height - 2}" rx="19" fill="#fff"/>
      <circle cx="${divider}" cy="1" r="12" fill="#000"/>
      <circle cx="${divider}" cy="${height - 1}" r="12" fill="#000"/></mask></defs>
    <g mask="url(#ticket)">
    <rect width="100%" height="100%" fill="${background}"/>
    ${poster}
    <rect x="1" y="1" width="1098" height="${height - 2}" rx="19" fill="none" stroke="${accent}" stroke-width="2"/>
    <path d="M${divider} 12V${height - 12}" stroke="${stubText}" stroke-opacity=".38" stroke-dasharray="4 5"/>
    ${lines.join('')}
    <text x="${stubX}" y="${qrTop + qrSize + 26}" fill="${stubText}" text-anchor="middle" font-family="DejaVu Sans" font-size="17">№ ${escapeHtml(record.id)}</text>
    <text x="${stubX}" y="${qrTop + qrSize + 53}" fill="${stubText}" text-anchor="middle" font-family="DejaVu Sans" font-size="18">Покажите приглашение на входе</text>
    </g>
  </svg>`

  return sharp(Buffer.from(svg)).composite([{
    input: qr,
    left: stubX - Math.floor(qrSize / 2),
    top: qrTop,
  }]).png().toBuffer()
}

function ticketCard(record, link, cid) {
  const seats = record.places.map(place => `
    <p style="margin:0 0 4px;font:700 28px/1.1 Arial,sans-serif;color:#171d3a">Место ${escapeHtml(place.number)}</p>
    <p style="margin:0 0 10px;font:14px/1.4 Arial,sans-serif;color:#444a63">${escapeHtml(seatLocation(place).replace(' · Ряд ', ' · ряд '))}</p>`).join('')
  const qrLabel = record.places.length === 1 ? 'QR-код места ' + record.places[0].number : 'QR-код приглашения'

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 12px;border:1px solid #d9c492;border-radius:12px;background-color:#fffdf8">
      <tr>
        <td class="ticket-mail-info" valign="middle" style="padding:14px;color:#171d3a;overflow-wrap:anywhere">
          ${seats}
          <p style="margin:0 0 10px;font:12px/1.4 Arial,sans-serif;color:#555970">№ ${escapeHtml(record.id)}</p>
          <table role="presentation" cellspacing="0" cellpadding="0" border="0">
            <tr><td bgcolor="#edca81" style="border-radius:7px">
              <a href="${escapeHtml(link)}" style="display:block;padding:10px 11px;border:1px solid #dab365;border-radius:7px;font:700 14px/1.25 Arial,sans-serif;color:#241b14;text-decoration:none">Открыть приглашение</a>
            </td></tr>
          </table>
        </td>
        <td class="ticket-mail-qr" width="160" align="center" valign="middle" style="width:160px;padding:10px 8px;border-left:1px dashed #d9c492">
          <a href="${escapeHtml(link)}" style="text-decoration:none"><img src="cid:${escapeHtml(cid)}" width="140" height="140" alt="${escapeHtml(qrLabel)}" style="display:block;width:140px;height:140px;border:0;margin:0 auto;background-color:#ffffff;color:#171d3a"></a>
        </td>
      </tr>
    </table>`
}

function ticketFilename(record, used) {
  const slug = value => String(value).normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')
  const [place] = record.places
  const stem = record.places.length === 1
    ? `${slug(seatSection(place.section)).slice(0, 60) || 'Зал'}-ряд-${slug(place.row)}-место-${slug(place.number)}`
    : 'kruzheva-' + slug(record.id)
  let name = stem + '.png'
  for (let index = 2; used.has(name.toLowerCase()); index++) name = `${stem}-${index}.png`
  used.add(name.toLowerCase())
  return name
}

export async function buildTicketMail(recipient, entries, recovery = false) {
  const attachments = []
  const groups = new Map()
  const filenames = new Set()
  for (const { record, event, link, manageLink } of entries) {
    const cid = record.id.toLowerCase() + '@kruzheva-ticket'
    const qrPayload = record.bookingId ? JSON.stringify(['KRUZHEVA', record.id, event.id, record.places[0].id]) : link
    // Keep the PNG on whole QR modules with a four-module white margin.
    const modules = QRCode.create(qrPayload, { errorCorrectionLevel: 'M' }).modules.size + 8
    const scale = Math.max(1, Math.floor(304 / modules))
    const qr = await QRCode.toBuffer(qrPayload, { scale, margin: 4, errorCorrectionLevel: 'M' })
    const title = event.title || 'Концерт «Кружева»'
    const whenAndWhere = dateLabel(event) + ' · ' + (event.venue?.name || 'Площадка уточняется')
    attachments.push({ content: qr, cid, contentType: 'image/png', contentDisposition: 'inline' })
    attachments.push({
      filename: ticketFilename(record, filenames),
      content: await ticketImage(record, event, title, whenAndWhere, qr, modules * scale),
      contentType: 'image/png',
      contentDisposition: 'attachment',
    })
    const key = JSON.stringify([event.id, record.bookingId || record.id])
    if (!groups.has(key)) groups.set(key, { event, guest: record.guest, tickets: [], manageLink })
    groups.get(key).tickets.push({ record, link, cid })
  }
  const placeCount = entries.reduce((sum, { record }) => sum + record.places.length, 0)
  const unit = { one: 'место', few: 'места', many: 'мест', other: 'места' }[new Intl.PluralRules('ru').select(placeCount)]
  const heading = (placeCount === 1 ? 'Ваше приглашение' : 'Ваши приглашения') + ` · ${placeCount} ${unit}`
  const hint = placeCount === 1
    ? 'На входе покажите приглашение. Его можно заранее сохранить из вложения.'
    : 'На входе покажите приглашение на каждое место. Их можно заранее сохранить из вложений.'
  const footer = 'Если вы не оформляли приглашение, проигнорируйте письмо.'
  const sections = Array.from(groups.values(), ({ event, guest, tickets, manageLink }, index) => {
    const title = event.title || 'Концерт «Кружева»'
    const when = dateLabel(event, true)
    const venue = event.venue?.name || 'Площадка уточняется'
    const address = typeof event.venue?.address === 'string' ? event.venue.address.trim() : ''
    const cards = tickets.map(({ record, link, cid }) => ticketCard(record, link, cid))
    const ticketText = tickets.map(({ record, link }) => [
      ...record.places.map(place => seatLocation(place) + ' · Место ' + place.number),
      'Номер приглашения: ' + record.id,
      'Открыть приглашение: ' + link,
    ].join('\n'))

    return {
      text: [title, when, venue, ...(address ? [address] : []), guest, '', ...(index === 0 ? [hint, ''] : []), ticketText.join('\n\n'), ...(manageLink ? ['', 'Управлять приглашениями: ' + manageLink] : [])].join('\n'),
      html: `
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 10px">
          <tr><td bgcolor="#171d3a" style="padding:17px 16px;border:1px solid #d8b66e;border-radius:12px;color:#ffffff">
            <h2 style="margin:0 0 7px;font:700 25px/1.15 Georgia,serif;color:#f0d08a">${escapeHtml(title)}</h2>
            <p style="margin:0 0 5px;font:700 15px/1.4 Arial,sans-serif;color:#ffffff">${escapeHtml(when)}</p>
            <p style="margin:0;font:14px/1.4 Arial,sans-serif;color:#ffffff">${escapeHtml(venue)}</p>
            ${address ? `<p style="margin:2px 0 0;font:14px/1.4 Arial,sans-serif;color:#e5e4ef">${escapeHtml(address)}</p>` : ''}
            <p style="margin:8px 0 0;font:14px/1.4 Arial,sans-serif;color:#e5e4ef">${escapeHtml(guest)}</p>
          </td></tr>
        </table>
        ${index === 0 ? `<p style="margin:0 0 14px;font:14px/1.4 Arial,sans-serif;color:#444a63">${hint}</p>` : ''}
        ${cards.join('')}
        ${manageLink ? `<p style="margin:12px 0 16px;font:14px/1.4 Arial,sans-serif"><a href="${escapeHtml(manageLink)}" style="color:#453463">Управлять приглашениями</a> · Можно отменить приглашения на одно или несколько мест.</p>` : ''}`,
    }
  })
  return {
    from: { name: fromName, address: fromEmail },
    to: recipient,
    subject: recovery ? 'Ваши приглашения — Кружева' : (entries.length > 1 ? 'Приглашения — ' : 'Приглашение — ') + (entries[0].event.title || 'Кружева'),
    text: [heading, sections.map(section => section.text).join('\n\n---\n\n'), footer].join('\n\n'),
    html: `
      <style>
        @media only screen and (max-width: 480px) {
          td.ticket-mail-info, td.ticket-mail-qr { display:block !important; width:auto !important; }
          td.ticket-mail-qr { border-left:0 !important; border-top:1px dashed #d9c492 !important; }
          td.ticket-mail-qr img { width:160px !important; height:160px !important; }
        }
      </style>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
        <tr><td align="center" style="padding:14px 8px">
          <!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
          <div style="max-width:560px;text-align:left">
            <h1 style="margin:0 0 12px;font:700 30px/1.15 Georgia,serif;color:#171d3a">${heading}</h1>
            ${sections.map(section => section.html).join('')}
            <p style="margin:12px 0 0;font:13px/1.4 Arial,sans-serif;color:#555970">${footer}</p>
          </div>
          <!--[if mso]></td></tr></table><![endif]-->
        </td></tr>
      </table>`,
    attachments,
  }
}

export async function sendTicketMail(recipient, entries, recovery = false, { messageId } = {}) {
  if (!transport) throw new Error('SMTP не настроен')
  let message
  try {
    message = await buildTicketMail(recipient, entries, recovery)
  } catch {
    throw new MailCompositionError()
  }
  await transport.sendMail(messageId ? { ...message, messageId } : message)
}

export function buildEmailVerificationMail(recipient, code, { purpose } = {}) {
  const heading = 'Подтверждение электронной почты'
  const instruction = 'Введите этот код в окне подтверждения на сайте «Кружева».'
  const validity = purpose === 'checkout'
    ? 'Код действует до окончания удержания мест. Оставшееся время видно на странице оформления. Повторная отправка кода не продлевает удержание.'
    : 'Код действует 10 минут.'
  const footer = 'Если вы не запрашивали код, просто проигнорируйте это письмо.'
  return {
    from: { name: fromName, address: fromEmail },
    to: recipient,
    subject: 'Код подтверждения почты — Кружева',
    text: [heading, instruction, code, validity, footer].join('\n\n'),
    html: `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f8f7fd">
      <tr><td align="center" style="padding:16px 8px">
        <!--[if mso]><table role="presentation" width="520" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;border:1px solid #e2dce9;border-radius:12px">
          <tr><td bgcolor="#171d3a" style="padding:18px 20px;border-radius:11px 11px 0 0">
            <h1 style="margin:0;color:#ffffff;font:700 25px/1.2 Georgia,serif">${heading}</h1>
          </td></tr>
          <tr><td bgcolor="#ffffff" style="padding:18px 20px;border-radius:0 0 11px 11px;color:#171d3a;font:15px/1.5 Arial,sans-serif">
            <p style="margin:0 0 16px">${instruction}</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
              <tr><td align="center" bgcolor="#f5e3b8" style="padding:14px 12px;border:1px solid #e7c581;border-radius:8px;color:#241b14;font:700 32px/1.25 Arial,sans-serif;letter-spacing:3px">${escapeHtml(code)}</td></tr>
            </table>
            <p style="margin:12px 0 0;color:#444a63">${validity}</p>
            <p style="margin:12px 0 0;color:#555970;font-size:13px">${footer}</p>
          </td></tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td></tr>
    </table>`,
  }
}

export async function sendEmailVerificationCode(recipient, code, options) {
  if (!transport) throw new Error('SMTP не настроен')
  await transport.sendMail(buildEmailVerificationMail(recipient, code, options))
}

export function buildCancellationMail(recipient, event, link) {
  const heading = 'Отмена приглашений'
  const title = event.title || 'Концерт «Кружева»'
  const instruction = 'Выберите места и подтвердите отмену приглашений.'
  const notice = 'Ссылка действует 30 минут. Приглашения действуют до подтверждения отмены.'
  const footer = 'Если вы не запрашивали отмену, просто проигнорируйте это письмо.'
  const action = 'Выбрать места для отмены'
  return {
    from: { name: fromName, address: fromEmail },
    to: recipient,
    subject: 'Отмена приглашений — Кружева',
    text: [heading, title, instruction, action + ': ' + link, notice, footer].join('\n\n'),
    html: `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
      <tr><td align="center" style="padding:16px 8px">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;border:1px solid #e2dce9;border-radius:12px">
          <tr><td bgcolor="#171d3a" style="padding:18px 20px;border-radius:11px 11px 0 0">
            <h1 style="margin:0;color:#ffffff;font:700 25px/1.2 Georgia,serif">${heading}</h1>
          </td></tr>
          <tr><td bgcolor="#ffffff" style="padding:18px 20px;border-radius:0 0 11px 11px;color:#171d3a;font:15px/1.5 Arial,sans-serif">
            <p style="margin:0 0 8px;font-weight:700">${escapeHtml(title)}</p>
            <p style="margin:0 0 14px">${instruction}</p>
            <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="#edca81" style="border-radius:8px">
              <a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 14px;color:#241b14;text-decoration:none;font-weight:700">${action}</a>
            </td></tr></table>
            <p style="margin:14px 0 0;color:#444a63">${notice}</p>
            <p style="margin:12px 0 0;color:#555970;font-size:13px">${footer}</p>
          </td></tr>
        </table>
      </td></tr>
    </table>`,
  }
}

export async function sendCancellationMail(recipient, event, link) {
  if (!transport) throw new Error('SMTP не настроен')
  let message
  try {
    message = buildCancellationMail(recipient, event, link)
  } catch {
    throw new MailCompositionError()
  }
  await transport.sendMail(message)
}

export function buildSupportMail({ name, email, message, page, reference }, recipient = process.env.SUPPORT_TO_EMAIL?.trim() || fromEmail) {
  const organizer = normalizeMailbox(recipient)
  const sender = normalizeMailbox(email)
  if (!organizer || !sender) throw new MailCompositionError()
  return {
    from: { name: fromName, address: fromEmail },
    to: [{ address: organizer }],
    replyTo: { name, address: sender },
    subject: `Обращение ${reference} — Кружева`,
    text: `Номер обращения: ${reference}\nИмя: ${name}\nПочта: ${sender}\nСтраница: ${page}\n\nСообщение:\n${message}`,
  }
}

export function buildSupportConfirmation({ name, email, reference }) {
  const recipient = normalizeMailbox(email)
  if (!recipient) throw new MailCompositionError()
  return {
    from: { name: fromName, address: fromEmail },
    to: [{ address: recipient }],
    subject: `Обращение ${reference} получено — Кружева`,
    text: `Здравствуйте, ${name}.\n\nОбращение № ${reference} получено. Сохраните этот номер, чтобы при необходимости уточнить статус. Организатор сможет ответить на этот адрес.\n\nЕсли вы не отправляли обращение, просто проигнорируйте это письмо.`,
  }
}

export async function sendSupportMail(details) {
  if (!transport) throw new Error('SMTP не настроен')
  await transport.sendMail(buildSupportMail(details))
}

export async function sendSupportConfirmation(details) {
  if (!transport) throw new Error('SMTP не настроен')
  await transport.sendMail(buildSupportConfirmation(details))
}

export function buildOrganizerLinkMail({ email, purpose, link }) {
  const to = normalizeMailbox(email)
  if (!to) throw new MailCompositionError()
  const labels = {
    invite: ['Кружева — доступ в кабинет организатора', 'Для вас создана учётная запись в кабинете организатора сайта ансамбля танца «Кружева». Чтобы начать работу, установите личный пароль.', 'Установить пароль', '24 часов'],
    reset: ['Кружева — восстановление пароля', 'Чтобы восстановить доступ к кабинету организатора, установите новый пароль.', 'Установить новый пароль', '30 минут'],
    email: ['Кружева — подтверждение нового адреса', 'Подтвердите новый адрес электронной почты для кабинета организатора.', 'Подтвердить адрес', '30 минут'],
  }
  if (!Object.hasOwn(labels, purpose)) throw new MailCompositionError()
  const [subject, intro, button, duration] = labels[purpose]
  const notice = `Ссылка действительна в течение ${duration} и может быть использована только один раз.`
  const ignore = 'Если вы не ожидали этого письма, проигнорируйте его.'
  return {
    from: { name: fromName, address: fromEmail }, to: [{ address: to }], subject,
    text: `Здравствуйте!\n\n${intro}\n\n${button}: ${link}\n\n${notice}\n${ignore}`,
    html: `<div lang="ru" style="background:#f8f6f1;padding:20px;font:16px/1.6 Arial,sans-serif;color:#131833"><div style="background:#fff;max-width:560px;margin:0 auto;border-radius:12px;padding:22px"><p style="font:700 29px Georgia,serif;color:#84641a">Кружева</p><p>Здравствуйте!</p><p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(link)}" style="display:inline-block;background:#141936;color:white;padding:13px 18px;border-radius:9px;text-decoration:none">${escapeHtml(button)}</a></p><p>${escapeHtml(notice)}</p><p>${escapeHtml(ignore)}</p></div></div>`,
  }
}
export async function sendOrganizerLinkMail(data) {
  if (!transport) throw new Error('SMTP не настроен')
  const result = await transport.sendMail(buildOrganizerLinkMail(data))
  if (!result.accepted?.length) throw new Error('SMTP не принял сообщение')
}
