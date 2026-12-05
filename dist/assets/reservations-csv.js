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
        booking.phone, booking.email, booking.id, place.section, place.row, place.number,
      ], phoneColumn))
    }
  }
  return '\uFEFF' + rows.join('\r\n')
}
