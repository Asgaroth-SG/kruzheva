import { Q as QRCode } from './browser-BeMEBtOm.js'
import { C as loadUploadedFont } from './demo-events-flow-v3.js'
import { invitationQrPayload } from './seat-invitation.js'
import { seatLocation } from './seat-label.js?v=invitation-design'

export { seatLocation }

// These are the title choices in the event editor.
const titleFonts = {
  classic: { family: '"Cormorant Garamond", Georgia, serif', weight: 700 },
  modern: { family: '"Manrope Variable", Arial, sans-serif', weight: 750 },
  editorial: { family: 'Georgia, serif', style: 'italic', weight: 400 },
  playfair: { family: '"Playfair Display", Georgia, serif', weight: 600 },
  oswald: { family: 'Oswald, Arial, sans-serif', weight: 600 },
  marck: { family: '"Marck Script", cursive', weight: 400 },
}

function titleFontCss(font, size) {
  return `${font.style || 'normal'} ${font.weight} ${size}px ${font.family}`
}

export async function invitationTitleFont(event) {
  const { font: choice, fontData } = event.theme || {}
  let font = Object.hasOwn(titleFonts, choice) ? titleFonts[choice] : titleFonts.classic
  if (choice === 'custom' && /^data:[\w.+/-]*;base64,[A-Za-z0-9+/]+=*$/i.test(fontData)) {
    try {
      const family = await loadUploadedFont(fontData)
      font = { family: `"${family}", Georgia, serif`, weight: 400 }
    } catch {
      // Use the classic title if the uploaded font cannot be read.
    }
  }
  await document.fonts.load(titleFontCss(font, 66), event.title || 'Кружева').catch(() => {})
  return font
}

const dateFormatter = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const hexColor = /^#[0-9a-f]{6}$/i
const luminance = color => {
  const [red, green, blue] = color.slice(1).match(/../g).map(channel => {
    const value = Number.parseInt(channel, 16) / 255
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4
  })
  return .2126 * red + .7152 * green + .0722 * blue
}

export function invitationPhoto(theme) {
  const source = theme?.poster
  if (typeof source !== 'string' || source.length > 22_000_000 || !/^data:image\/(?:webp|jpeg|png);base64,[a-z0-9+/]+=*$/i.test(source)) return null
  const position = Number(theme.photoPosition ?? 60)
  return { source, position: Number.isFinite(position) ? Math.max(0, Math.min(100, position)) : 60 }
}

export async function loadInvitationPhoto(theme) {
  const photo = invitationPhoto(theme)
  if (!photo) return null
  const image = new Image()
  image.src = photo.source
  try {
    await image.decode()
    return { image, position: photo.position }
  } catch {
    return null
  }
}

export function invitationPalette(theme, hasPhoto = false) {
  const background = hexColor.test(theme?.background) ? theme.background : '#10152d'
  const accent = hexColor.test(theme?.accent) ? theme.accent : '#f0d08a'
  // Text stays inside the area shaded with at least 75% navy.
  const surface = luminance(hasPhoto ? '#4c4f62' : background)
  const highlight = luminance(accent)
  const contrast = (Math.max(surface, highlight) + .05) / (Math.min(surface, highlight) + .05)
  const text = surface > .179 ? '#000000' : '#ffffff'
  return { background, accent, text, heading: contrast >= 4.5 ? accent : text }
}

export function invitationEventLine(event) {
  const date = event.date && new Date(event.date + 'T12:00:00Z')
  const when = date && Number.isFinite(date.valueOf())
    ? dateFormatter.format(date) + (event.time ? ' в ' + event.time : '')
    : 'Дата уточняется'
  return when + ' · ' + (event.venue?.name || 'Площадка уточняется')
}

function qrMatrix(ticket, event) {
  return QRCode.create(invitationQrPayload(ticket, event.id), { errorCorrectionLevel: 'M' }).modules
}

function paintQr(context, matrix, x, y, cell) {
  const width = (matrix.size + 8) * cell
  context.fillStyle = '#ffffff'
  context.fillRect(x, y, width, width)
  context.fillStyle = '#000000'
  for (let row = 0; row < matrix.size; row++) {
    for (let column = 0; column < matrix.size; column++) {
      if (matrix.get(row, column)) context.fillRect(x + (column + 4) * cell, y + (row + 4) * cell, cell, cell)
    }
  }
}

export function drawInvitationQr(canvas, ticket, event) {
  const matrix = qrMatrix(ticket, event)
  canvas.width = canvas.height = (matrix.size + 8) * 6
  paintQr(canvas.getContext('2d'), matrix, 0, 0, 6)
}

function titleLines(context, value, width) {
  if (context.measureText(value).width <= width) return [value]
  const words = value.split(/\s+/)
  let first = words.shift()
  while (words.length > 1 && context.measureText(first + ' ' + words[0]).width <= width) {
    first += ' ' + words.shift()
  }
  return words.length ? [first, words.join(' ')] : [first]
}

export async function invitationImage(ticket, event) {
  const [titleFont, photo] = await Promise.all([invitationTitleFont(event), loadInvitationPhoto(event.theme)])
  const bodyFont = '"Manrope Variable", Arial, sans-serif'
  await document.fonts.load(`400 21px ${bodyFont}`, 'Место Приглашение').catch(() => {})
  const canvas = document.createElement('canvas')
  canvas.width = 1100
  const context = canvas.getContext('2d')
  const textWidth = photo ? 645 : 684
  context.font = titleFontCss(titleFont, 62)
  const lines = titleLines(context, event.title || 'Кружева', textWidth)
  const detailsTop = 176 + (lines.length - 1) * 70
  const places = ticket.places
  canvas.height = Math.max(480, detailsTop + 170 + (places.length - 1) * 34)
  const divider = 770
  const { background, accent, heading, text } = invitationPalette(event.theme, Boolean(photo))
  context.save()
  context.beginPath()
  context.roundRect(1, 1, canvas.width - 2, canvas.height - 2, 19)
  context.clip()
  context.fillStyle = background
  context.fillRect(0, 0, canvas.width, canvas.height)
  if (photo) {
    const { image, position } = photo
    const scale = Math.max(divider / image.naturalWidth, canvas.height / image.naturalHeight)
    const cropWidth = divider / scale
    const cropHeight = canvas.height / scale
    context.drawImage(image, (image.naturalWidth - cropWidth) * position / 100,
      (image.naturalHeight - cropHeight) / 2, cropWidth, cropHeight, 0, 0, divider, canvas.height)
    const shade = context.createLinearGradient(0, 0, divider, 0)
    shade.addColorStop(0, '#10152d')
    shade.addColorStop(.27, '#10152d')
    shade.addColorStop(.41, 'rgba(16, 21, 45, .95)')
    shade.addColorStop(.64, 'rgba(16, 21, 45, .83)')
    shade.addColorStop(.9, 'rgba(16, 21, 45, .75)')
    shade.addColorStop(1, 'rgba(16, 21, 45, .42)')
    context.fillStyle = shade
    context.fillRect(0, 0, divider, canvas.height)
    const bottomShade = context.createLinearGradient(0, 0, 0, canvas.height)
    bottomShade.addColorStop(.65, 'rgba(16, 21, 45, 0)')
    bottomShade.addColorStop(1, 'rgba(16, 21, 45, .61)')
    context.fillStyle = bottomShade
    context.fillRect(0, 0, divider, canvas.height)
  }
  context.strokeStyle = accent
  context.lineWidth = 2
  context.stroke()
  context.strokeStyle = invitationPalette(event.theme).text
  context.globalAlpha = .38
  context.beginPath()
  context.lineWidth = 1
  context.setLineDash([4, 5])
  context.moveTo(divider, 12)
  context.lineTo(divider, canvas.height - 12)
  context.stroke()
  context.setLineDash([])
  context.globalAlpha = 1

  context.fillStyle = heading
  context.font = `750 17px ${bodyFont}`
  context.fillText('ЭЛЕКТРОННОЕ ПРИГЛАШЕНИЕ', 43, 62)
  context.font = titleFontCss(titleFont, 62)
  lines.forEach((line, index) => context.fillText(line, 43, 132 + index * 70, textWidth))
  context.fillStyle = text
  context.font = `21px ${bodyFont}`
  context.fillText(invitationEventLine(event), 43, detailsTop, textWidth)
  context.fillText(ticket.guest, 43, detailsTop + 29, textWidth)
  context.strokeStyle = text
  context.globalAlpha = .28
  context.beginPath()
  context.moveTo(43, detailsTop + 55)
  context.lineTo(727, detailsTop + 55)
  context.stroke()
  context.globalAlpha = 1
  if (places.length === 1) {
    context.font = `750 42px ${bodyFont}`
    context.fillText('Место ' + places[0].number, 43, detailsTop + 108, textWidth)
    context.font = `21px ${bodyFont}`
    context.fillText(seatLocation(places[0]), 43, detailsTop + 143, textWidth)
  } else {
    context.font = `750 21px ${bodyFont}`
    places.forEach((place, index) => {
      context.fillText(seatLocation(place) + ' · Место ' + place.number, 43, detailsTop + 101 + index * 34, textWidth)
    })
  }

  const matrix = qrMatrix(ticket, event)
  const cell = Math.max(1, Math.floor(304 / (matrix.size + 8)))
  const size = cell * (matrix.size + 8)
  const qrTop = Math.floor((canvas.height - size - 64) / 2)
  paintQr(context, matrix, 935 - Math.floor(size / 2), qrTop, cell)
  context.fillStyle = invitationPalette(event.theme).text
  context.textAlign = 'center'
  context.font = `17px ${bodyFont}`
  context.fillText('№ ' + ticket.id, 935, qrTop + size + 26, 300)
  context.font = `18px ${bodyFont}`
  context.fillText('Покажите приглашение на входе', 935, qrTop + size + 53, 300)
  context.restore()
  context.globalCompositeOperation = 'destination-out'
  for (const y of [1, canvas.height - 1]) {
    context.beginPath()
    context.arc(divider, y, 12, 0, Math.PI * 2)
    context.fill()
  }
  context.globalCompositeOperation = 'source-over'
  return canvas
}

export async function downloadInvitation(ticket, event) {
  const canvas = await invitationImage(ticket, event)
  const file = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!file) throw new Error('PNG unavailable')
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = 'kruzheva-' + ticket.id + '.png'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
