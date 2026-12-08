import assert from 'node:assert/strict'
import { entryListDisplayRows, normalizeEntryListDownload, parseEntryCsv, serializeEntryListCsv, serializeReservationsCsv } from '../dist/assets/reservations-csv.js'

// Read quoted cells independently of the exporter; a bare separator or newline is only valid outside a cell.
function parse(csv) {
  assert.equal(csv[0], '\uFEFF')
  const rows = []
  const cell = /"((?:[^"]|"")*)"(;|\r\n|$)/y
  let row = []
  for (let offset = 1; offset < csv.length;) {
    cell.lastIndex = offset
    const match = cell.exec(csv)
    assert.ok(match, `Invalid quoted CSV cell at offset ${offset}`)
    row.push(match[1].replaceAll('""', '"'))
    if (match[2] !== ';') {
      rows.push(row)
      row = []
    }
    offset = cell.lastIndex
  }
  assert.equal(row.length, 0)
  return rows
}

const headers = [
  'Событие', 'ФИО', 'Фамилия', 'Имя', 'Отчество', 'Телефон', 'Адрес почты',
  'Код оформления', 'Сектор', 'Ряд', 'Место',
]
assert.deepEqual(parse(serializeReservationsCsv('Тест', [])), [headers])

const examples = [
  ['Иванова Анна', 'Иванова Анна'],
  ['Test Guest', 'Test Guest'],
  ['a,b', 'a,b'],
  ['a;b', 'a;b'],
  ['Анна "А"', 'Анна "А"'],
  ['строка\nвторая', 'строка\nвторая'],
  ['строка\rвторая', 'строка\rвторая'],
  ['строка\r\nвторая', 'строка\r\nвторая'],
  ['', ''],
  [undefined, ''],
  [null, ''],
  ['Ёлка 你好 🎵', 'Ёлка 你好 🎵'],
  ['П'.repeat(8192), 'П'.repeat(8192)],
  ['2027-05-17 19:00:00', '2027-05-17 19:00:00'],
  ['01234567', "'01234567"],
  ['12345678901234567890', "'12345678901234567890"],
  ['=1+1', "'=1+1"],
  ['+1+1', "'+1+1"],
  ['-1+1', "'-1+1"],
  ['@SUM(1,1)', "'@SUM(1,1)"],
  ['  =1+1', "'  =1+1"],
  ['\t=1+1', "'\t=1+1"],
  ['\r\n=1+1', "'\r\n=1+1"],
  [' \u200b\u0001=1+1', "' \u200b\u0001=1+1"],
  ['\u00a0＝1+1', "'\u00a0＝1+1"],
  ['\tтекст', "'\tтекст"],
  ['значение";\r\n"итог",ещё', 'значение";\r\n"итог",ещё'],
]
const phones = ['+7 000 000-00-00', '0001234', '12345678901234567890', '', undefined]
const bookings = examples.map(([value], index) => ({
  id: 'TEST' + index,
  guest: value,
  lastName: value,
  firstName: 'Имя',
  middleName: null,
  phone: phones[index % phones.length],
  email: 'guest@example.test',
  places: [{ section: value, row: 1, number: index + 1 }],
  emailVerificationToken: 'internal-token-test',
  password: 'internal-password-test',
  code: 'internal-code-test',
  sessionKey: 'internal-key-test',
}))
bookings[0].places.push({ section: 'Сектор Б', row: '2А', number: 42, secret: 'internal-seat-test' })
const before = structuredClone(bookings)
const title = 'Концерт, "проверка"'
const csv = serializeReservationsCsv(title, bookings)
const rows = parse(csv)
assert.deepEqual(rows[0], headers)
assert.equal(rows.length, examples.length + 2)
for (const row of rows) assert.equal(row.length, headers.length)
assert.deepEqual(rows[2].slice(8), ['Сектор Б', '2А', '42'])
for (const [index, [, expected]] of examples.entries()) {
  const phone = bookings[index].phone
  assert.deepEqual(rows[index === 0 ? 1 : index + 2], [
    title, expected, expected, 'Имя', '', phone ? "'" + phone : '',
    'guest@example.test', 'TEST' + index, expected, '1', String(index + 1),
  ])
}
assert.equal(parse(serializeReservationsCsv(' =1+1', [bookings[0]]))[1][0], "' =1+1")
assert.deepEqual(bookings, before)
assert.doesNotMatch(csv, /internal-(?:token|password|code|key|seat)-test/)
console.log('CSV serialization checks passed')

const entryHeader = ['Номер приглашения', 'Сектор', 'Ряд', 'Место']
assert.deepEqual(parse(serializeEntryListCsv([])), [entryHeader])
const online = {
  ...bookings[0], id: 'TESTBOOKING', places: [
    { id: 'p-3-10', section: 'Партер · ряды 1–7', row: 3, number: 10 },
    { id: 'p-3-2', section: 'Партер · ряды 1–7', row: 3, number: 2 },
  ], seatOrdinals: { 'p-3-2': 4, 'p-3-10': 3 },
}
const manual = { ...bookings[0], id: '0001234567', emailVerified: false,
  places: [{ section: 'Балкон', row: '02', number: 1 }] }
const entryList = serializeEntryListCsv([online, manual])
assert.deepEqual(parse(entryList), [
  entryHeader, ["'0001234567", 'Балкон', "'02", '1'],
  ['TESTBOOKING-4', 'Партер', '3', '2'], ['TESTBOOKING-3', 'Партер', '3', '10'],
])
assert.doesNotMatch(entryList, /Иванова|guest@example|\+7 |internal-/)
assert.equal(parse(serializeEntryListCsv([{ id: 'TESTMANUAL', places: [{ section: ' ＝1+1', row: 1, number: 1 }] }]))[1][1], "' ＝1+1")
console.log('Entry list CSV checks passed')

assert.deepEqual(parseEntryCsv(serializeEntryListCsv([online, manual])), parse(entryList).slice(1))
assert.deepEqual(parseEntryCsv(serializeEntryListCsv([])), [])
const escaped = [{ id: 'TEST', places: [{ section: 'Ложа; "А"\r\nБалкон', row: 'Б', number: 1 }] }]
assert.deepEqual(parseEntryCsv(serializeEntryListCsv(escaped)), [['TEST', 'Ложа; "А"\r\nБалкон', 'Б', '1']])
assert.throws(() => parseEntryCsv(serializeEntryListCsv([]) + '\r\n"bad";'))

const bookedSector = { id: 'TEST', places: [{ section: 'Партер · ряды 1–7', row: 7, number: 12 }] }
assert.deepEqual(parse(serializeReservationsCsv('Тест', [bookedSector]))[1].slice(8), ['Партер', '7', '12'])
const legacy = entryList.replaceAll('"Партер"', '"Партер · ряды 1–7"')
assert.notEqual(legacy, entryList)
assert.deepEqual(entryListDisplayRows(legacy), parse(entryList).slice(1))
assert.equal(normalizeEntryListDownload(legacy), entryList)
assert.equal(normalizeEntryListDownload(serializeEntryListCsv(escaped)), serializeEntryListCsv(escaped))
assert.equal(normalizeEntryListDownload(serializeEntryListCsv([])), serializeEntryListCsv([]))
