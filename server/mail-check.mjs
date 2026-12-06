import assert from 'node:assert/strict'
import nodemailer from 'nodemailer'
import { simpleParser } from 'mailparser'
import sharp from 'sharp'
import { buildEmailVerificationMail, buildTicketMail, buildSupportMail, buildSupportConfirmation } from './mailer.mjs'

const bookingId = 'A1B2C3D4E5F60708'
const records = [7, 8].map((number, index) => ({
  id: bookingId + '-' + (index + 1), bookingId, guest: 'Иванова Анна',
  places: [{ id: 'P-2-' + number, section: 'Партер · ряды 1–7', row: 2, number }],
}))
const event = { id: 'concert', title: 'Отчётный концерт «Кружева»', date: '2027-05-17', time: '17:00', venue: { name: 'ЦКК «Патриот»', address: 'Ульяновск, просп. 50-летия ВЛКСМ, 15' }, theme: { font: 'marck', background: '#10152d', accent: '#f0d08a' } }
const photo = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#ce784b' } }).webp().toBuffer()
event.theme.poster = 'data:image/webp;base64,' + photo.toString('base64')
const links = ['https://test.asgaroth.ru/invitation.html#token=one', 'https://test.asgaroth.ru/invitation.html#token=two']
const manageLink = 'https://test.asgaroth.ru/manage-booking.html#token=fixture'
const mail = await buildTicketMail('anna@example.ru', records.map((record, index) => ({ record, event, link: links[index], manageLink })))
assert.equal(mail.to, 'anna@example.ru')
assert.match(mail.text, /Иванова Анна/)
assert.match(mail.text, /^Ваши приглашения · 2 места/)
for (const body of [mail.text, mail.html]) {
  assert.match(body, /На входе покажите приглашение на каждое место\./)
  assert.doesNotMatch(body, /На входе покажите QR-код/)
}
const single = await buildTicketMail('anna@example.ru', [{ record: records[0], event, link: links[0] }])
for (const body of [single.text, single.html]) {
  assert.match(body, /На входе покажите приглашение\./)
  assert.doesNotMatch(body, /На входе покажите QR-код/)
}
assert.ok(mail.text.includes('17 мая 2027 в 17:00'))
assert.ok(mail.html.includes(event.venue.address))
assert.equal(mail.html.split(manageLink).length - 1, 1)
assert.equal(mail.html.split(event.title).length - 1, 1)
assert.equal(mail.html.split(records[0].guest).length - 1, 1)
const inlineCodes = mail.attachments.filter(part => part.contentDisposition === 'inline')
const ticketFiles = mail.attachments.filter(part => part.contentDisposition === 'attachment')
assert.equal(inlineCodes.length, 2)
assert.equal(ticketFiles.length, 2)
for (const [index, record] of records.entries()) {
  assert.ok(mail.text.includes('Партер · Ряд 2 · Место ' + record.places[0].number))
  assert.ok(mail.text.includes(record.id))
  assert.ok(mail.html.includes(links[index]))
  assert.equal(ticketFiles[index].filename, `Партер-ряд-2-место-${record.places[0].number}.png`)
  assert.ok(mail.html.includes('cid:' + inlineCodes[index].cid))

  const qr = await sharp(inlineCodes[index].content).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const size = qr.info.width
  const { width, height } = await sharp(ticketFiles[index].content).metadata()
  assert.equal(width, 1100)
  const printed = await sharp(ticketFiles[index].content).extract({
    left: 935 - Math.floor(size / 2),
    top: Math.floor((height - size - 64) / 2),
    width: size,
    height: size,
  }).removeAlpha().toColourspace('srgb').raw().toBuffer()
  assert.deepEqual(printed, qr.data)
  const notch = await sharp(ticketFiles[index].content).extract({ left: 770, top: 4, width: 1, height: 1 }).raw().toBuffer()
  assert.equal(notch[3], 0)
  const pixel = async left => sharp(ticketFiles[index].content).extract({ left, top: 40, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
  assert.notDeepEqual(await pixel(700), Buffer.from([16, 21, 45]))
  assert.deepEqual(await pixel(1000), Buffer.from([16, 21, 45]))
}
assert.notDeepEqual(inlineCodes[0].content, inlineCodes[1].content)
const transport = nodemailer.createTransport({ streamTransport: true, buffer: true })
const { message } = await transport.sendMail({ ...mail, from: 'test@example.test' })
const parsed = await simpleParser(message, { skipImageLinks: true })
assert.deepEqual(parsed.attachments.filter(part => part.contentDisposition === 'attachment').map(part => part.filename), ticketFiles.map(part => part.filename))
assert.equal(parsed.attachments.filter(part => part.related).length, records.length)

const recovery = await buildTicketMail('anna@example.ru', [
  { record: records[0], event, link: links[0] },
  { record: records[1], event: { ...event, id: 'another', title: 'Другой концерт' }, link: links[1] },
], true)
assert.match(recovery.text, /^Ваши приглашения/)
assert.ok(recovery.html.includes(event.title))
assert.ok(recovery.html.includes('Другой концерт'))
for (const options of [{ purpose: 'checkout' }, undefined]) {
  const codeMail = buildEmailVerificationMail('anna@example.test', '007042', options)
  const { message } = await transport.sendMail({ ...codeMail, from: 'test@example.test' })
  const parsedCode = await simpleParser(message)
  const expected = options ? /до окончания удержания мест/ : /Код действует 10 минут/
  for (const body of [parsedCode.text, parsedCode.html]) {
    assert.match(body, /007042/)
    assert.match(body, expected)
    if (options) {
      assert.match(body, /не продлевает удержание/)
      assert.doesNotMatch(body, /Код действует 10 минут/)
    }
  }
}
const support = { name: 'Анна', email: '  ANNA+TEST@EXAMPLE.TEST  ', reference: 'TEST-1', message: 'Тест', page: '/' }
const letters = [
  [buildSupportMail(support, 'organizer@example.test'), 'organizer@example.test'],
  [buildSupportConfirmation(support), 'anna+test@example.test'],
]
for (const [letter, address] of letters) {
  const { envelope, message } = await transport.sendMail({ ...letter, from: 'test@example.test' })
  assert.deepEqual(envelope.to, [address])
  assert.deepEqual((await simpleParser(message)).to.value.map(entry => entry.address), [address])
}
assert.throws(() => buildSupportConfirmation({ ...support, email: 'a@example.test,b@example.test' }))
console.log('Mail composition check passed')
