import { seatSectionName } from "./seat-section-name.js"

const headers = [
  'Событие', 'ФИО', 'Фамилия', 'Имя', 'Отчество', 'Телефон', 'Адрес почты',
  'Код оформления', 'Сектор', 'Ряд', 'Место',
]
const phoneColumn = headers.indexOf('Телефон')

function csvCell(value, forceText) {
  const text = String(value ?? '')
  // Classify compatibility characters and leading invisible characters without changing the value.
  const comparable = text.normalize('NFKC')
  const formulaOrControl = /^[\p{White_Space}\p{Cc}\p{Cf}]*(?:[=+@-]|[\p{Cc}\p{Cf}])/u.test(comparable)
  const numericText = typeof value === 'string' && /^(?:0[0-9]+|[0-9]{16,})$/.test(comparable.trim())
  // The text marker goes inside the quoted field, before any whitespace or control characters.
  const safe = text && (forceText || formulaOrControl || numericText) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}

function csvRow(values, textColumn = -1) {
  return values.map((value, index) => csvCell(value, index === textColumn)).join(';')
}

export function serializeReservationsCsv(eventTitle, reservations) {
  const rows = [csvRow(headers)]
  for (const booking of reservations) {
    for (const place of booking.places) {
      rows.push(csvRow([
        eventTitle, booking.guest, booking.lastName, booking.firstName, booking.middleName,
        booking.phone, booking.email, booking.id, seatSectionName(place.section), place.row, place.number,
      ], phoneColumn))
    }
  }
  return '\uFEFF' + rows.join('\r\n')
}

const entryHeaders = ['Номер приглашения', 'Сектор', 'Ряд', 'Место']
const entryOrder = new Intl.Collator('ru', { numeric: true })

export function serializeEntryListCsv(reservations) {
  const places = reservations.flatMap(booking => {
    const individual = booking.email && booking.emailVerified !== false
    return booking.places.map((place, index) => {
      const ordinal = booking.seatOrdinals?.[place.id] ?? index + 1
      return [individual ? booking.id + '-' + ordinal : booking.id, seatSectionName(place.section), place.row, place.number]
    })
  })
  places.sort((a, b) => entryOrder.compare(a[1], b[1]) || entryOrder.compare(a[2], b[2]) ||
    entryOrder.compare(a[3], b[3]) || entryOrder.compare(a[0], b[0]))
  const rows = [csvRow(entryHeaders), ...places.map(row => csvRow(row))]
  return '\uFEFF' + rows.join('\r\n')
}

export function parseEntryCsv(text) {
  const csv = text.replace(/^\uFEFF/, "");
  const field = /"((?:[^"]|"")*)"/y;
  const rows = [];
  let i = 0;
  let row = [];
  while (i < csv.length) {
    field.lastIndex = i;
    const match = field.exec(csv);
    if (!match) throw new Error("Некорректный список.");
    row.push(match[1].replaceAll('""', '"'));
    i = field.lastIndex;
    if (csv[i] === ";") {
      if (++i === csv.length) throw new Error("Некорректный список.");
      continue;
    }
    if (i !== csv.length && csv.slice(i, i + 2) !== "\r\n") throw new Error("Некорректный список.");
    if (row.length !== entryHeaders.length) throw new Error("Некорректный список.");
    rows.push(row);
    row = [];
    if (i < csv.length) i += 2;
  }
  if (!rows.length || !entryHeaders.every((name, j) => rows[0][j] === name)) throw new Error("Некорректный список.");
  return rows.slice(1);
}

// Compatibility with an already-running server that returns the original long label.
export function entryListDisplayRows(csv) {
  return parseEntryCsv(csv).map(([id, section, row, place]) => [id, seatSectionName(section), row, place])
}

export function normalizeEntryListDownload(csv) {
  // Incoming fields are already protected by the server's CSV serializer.
  // Requote them without applying the protection prefixes a second time.
  const rows = [entryHeaders, ...entryListDisplayRows(csv)]
  return '\uFEFF' + rows.map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join(';')).join('\r\n')
}
