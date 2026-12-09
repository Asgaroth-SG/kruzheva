import { createOrganizerStore, AccountError, organizerOrigin } from './organizer-accounts.mjs'
import { organizerHttp } from './organizer-http.mjs'
import { createConsentStore } from './personal-data-consents.mjs'
import { initRetention, runRetention } from './personal-data-retention.mjs'
import { createServer } from 'node:http'
import { clientAddressResolver } from './client-address.mjs'
import sharp from 'sharp'
import { eventFontData, eventPosterData, vkContactUrl } from '../dist/assets/event-content-policy.js'
import { createHash, createHmac, randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DEFAULT_EVENT_TIME_ZONE, eventEndError, getBookingDeadline, getEventStatus, getEventTiming } from '../dist/assets/event-status.js'
import { mailEnabled, sendTicketMail, sendSupportMail, sendSupportConfirmation, sendCancellationMail, sendEmailVerificationCode, sendOrganizerLinkMail } from './mailer.mjs'
import { normalizeMailbox } from './mailbox.mjs'
import { serializeEntryListCsv } from '../dist/assets/reservations-csv.js'
import { logMailFailure, logRequestFailure, logStarted } from './logger.mjs'
import { compareLayouts, publishedLayoutIsValid, sameSeat, seatMap } from './hall-layout.mjs'

const port = Number(process.env.PORT || 3000)
const databasePath = process.env.DB_PATH || './data/kruzheva.sqlite'
const siteOrigin = organizerOrigin(process.env.SITE_ORIGIN)
const authMode = process.env.ORGANIZER_AUTH_MODE || 'legacy'
const password = process.env.ADMIN_PASSWORD
const maxPasswordBytes = 1024
if (!['legacy', 'migrate', 'accounts'].includes(authMode) ||
    (authMode !== 'accounts' && (!password || password.length < 12 || Buffer.byteLength(password) > maxPasswordBytes)))
  throw Object.assign(new Error('Check ORGANIZER_AUTH_MODE and ADMIN_PASSWORD (legacy or migrate only)'), { code: 'APP_CONFIGURATION' })
const eventTimeZone = process.env.EVENT_TIME_ZONE || DEFAULT_EVENT_TIME_ZONE
new Intl.DateTimeFormat('en', { timeZone: eventTimeZone })
const passwordSalt = randomBytes(32)
const passwordHash = authMode === 'accounts' ? null : scryptSync(password, passwordSalt, 32)
const sessions = new Map()
const adminSessionSeconds = 12 * 60 * 60
const adminSessionCap = 256
const sessionToken = req => /(?:^|;\s*)kruzheva_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1]
const sessionCookie = (token, maxAge) => `kruzheva_session=${token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${maxAge}${siteOrigin.startsWith('https:') ? '; Secure' : ''}`
function pruneSessions(now) {
  for (const [token, expiry] of sessions) if (expiry <= now) sessions.delete(token)
}

mkdirSync(dirname(databasePath), { recursive: true })
const db = new DatabaseSync(databasePath)
export { db as database }
db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;')
db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK (id=1), revision INTEGER NOT NULL, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reservations (id TEXT PRIMARY KEY, event_id TEXT NOT NULL, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS reservations_event ON reservations(event_id);
CREATE TABLE IF NOT EXISTS invitation_email_checks (
  reservation_id TEXT PRIMARY KEY REFERENCES reservations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
  email TEXT, code_hash TEXT, code_expires_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
  resend_after INTEGER NOT NULL DEFAULT 0, send_lease INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS recovery_challenges (
  token_hash TEXT PRIMARY KEY, event_id TEXT NOT NULL, email TEXT NOT NULL,
  code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
  resend_after INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS seat_holds (
  event_id TEXT NOT NULL, seat_id TEXT NOT NULL, token TEXT NOT NULL,
  expires_at INTEGER NOT NULL, deadline INTEGER NOT NULL, owner_ip TEXT NOT NULL,
  PRIMARY KEY(event_id, seat_id)
);
CREATE INDEX IF NOT EXISTS seat_holds_token ON seat_holds(token);
CREATE TABLE IF NOT EXISTS pending_invitations (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, event_id TEXT NOT NULL, layout TEXT NOT NULL,
  hold_token TEXT NOT NULL, expires_at INTEGER NOT NULL, value TEXT NOT NULL,
  code_hash TEXT, code_expires_at INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
  resend_after INTEGER NOT NULL DEFAULT 0, send_lease INTEGER NOT NULL DEFAULT 0, issued INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS checkout_mail_jobs (
  reservation_id TEXT PRIMARY KEY REFERENCES reservations(id) ON DELETE CASCADE,
  message_key TEXT NOT NULL, expires_at INTEGER NOT NULL, next_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, lease_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS checkout_mail_due ON checkout_mail_jobs(next_at,lease_until);
CREATE TABLE IF NOT EXISTS cancellation_mail_jobs (
  id TEXT PRIMARY KEY, event_id TEXT NOT NULL, reservation_id TEXT NOT NULL,
  mailbox_hash TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cancellation_mail_created ON cancellation_mail_jobs(created_at);
CREATE TABLE IF NOT EXISTS blocks (event_id TEXT NOT NULL, seat_id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(event_id,seat_id));
CREATE TABLE IF NOT EXISTS ticket_links (token_hash TEXT PRIMARY KEY, event_id TEXT NOT NULL, reservation_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ticket_links_reservation ON ticket_links(reservation_id);
CREATE TABLE IF NOT EXISTS booking_links (token_hash TEXT PRIMARY KEY, event_id TEXT NOT NULL, reservation_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS booking_links_reservation ON booking_links(reservation_id);
CREATE TABLE IF NOT EXISTS rate_limits (scope TEXT NOT NULL, key_hash TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS rate_limits_lookup ON rate_limits(scope,key_hash,at);
CREATE INDEX IF NOT EXISTS rate_limits_expiry ON rate_limits(at);`)
if (!db.prepare('PRAGMA table_info(pending_invitations)').all().some(column => column.name === 'code_mail_accepted')) {
  db.exec('ALTER TABLE pending_invitations ADD COLUMN code_mail_accepted INTEGER')
}
const emailCheckColumns = db.prepare('PRAGMA table_info(invitation_email_checks)').all().map(column => column.name)
for (const column of ['resend_after', 'send_lease']) {
  if (!emailCheckColumns.includes(column)) db.exec(`ALTER TABLE invitation_email_checks ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`)
}
if (!db.prepare('PRAGMA table_info(ticket_links)').all().some(column => column.name === 'seat_id')) {
  db.exec('ALTER TABLE ticket_links ADD COLUMN seat_id TEXT')
}
const consents = createConsentStore(db)
initRetention(db)
const organizerAccounts = createOrganizerStore(db, { origin: siteOrigin, consents })
const adminAuth = organizerHttp({ accounts: organizerAccounts, mode: authMode, body, send: (...args) => send(...args),
  fail: (...args) => fail(...args), requestIp: req => requestIp(req), limited, previousLegacyToken: sessionToken,
  retireLegacy: token => { if (token) sessions.delete(token) }, sendLink: sendOrganizerLinkMail,
  reportMailError: logMailFailure, secure: siteOrigin.startsWith('https:'), legacyCookie: sessionCookie,
})
const initialWorkspace = {
  venues: [{ id: 'patriot', name: 'ЦКК «Патриот»', address: '', sections: [{ key: 'P', name: 'Партер', rows: 10, width: 16, aisle: true }, { key: 'A', name: 'Амфитеатр', rows: 4, width: 18, aisle: true }] }],
  events: [{ id: 'kruzheva-template', title: 'Отчётный концерт «Кружева»', description: '', date: '', time: '17:00', venueId: 'patriot', theme: {}, published: null }],
}
db.prepare('INSERT OR IGNORE INTO workspace (id,revision,value) VALUES (1,0,?)').run(JSON.stringify(initialWorkspace))
db.prepare('DELETE FROM ticket_links WHERE expires_at<?').run(Date.now())
db.prepare('DELETE FROM invitation_email_checks WHERE expires_at<?').run(Date.now())
db.prepare('DELETE FROM recovery_challenges WHERE expires_at<?').run(Date.now())
db.prepare('DELETE FROM booking_links WHERE expires_at<?').run(Date.now())
db.prepare('DELETE FROM rate_limits WHERE at<?').run(Date.now() - 1800000)

const readWorkspace = () => {
  const row = db.prepare('SELECT revision,value FROM workspace WHERE id=1').get()
  return { revision: row.revision, workspace: JSON.parse(row.value) }
}
const rowsByEvent = (table, eventId) => db.prepare(`SELECT value FROM ${table} WHERE event_id=?`).all(eventId).map((row) => JSON.parse(row.value))
const allByEvent = (table) => {
  const result = {}
  for (const row of db.prepare(`SELECT event_id,value FROM ${table}`).all()) (result[row.event_id] ||= []).push(JSON.parse(row.value))
  return result
}
const layoutKey = (venue) => JSON.stringify([venue.id, venue.sections.map((section) => [section.key, section.name, section.rowLayout || [section.rows, section.width, section.aisle]])])
function publishedEvent(id) { return readWorkspace().workspace.events.find((event) => event.id === id)?.published }
function eventTiming(event, evaluatedAt = Date.now()) {
  return { ...getEventTiming(event, eventTimeZone), evaluatedAt }
}
function bookingClosesAt(event) {
  return getBookingDeadline(getEventTiming(event, eventTimeZone))
}
function ticketEvent(id) {
  const workspace = readWorkspace().workspace
  const record = workspace.events.find((event) => event.id === id)
  if (!record) return null
  const venue = record.published?.venue || workspace.venues.find((item) => item.id === record.venueId)
  const design = record.published?.theme || record.theme
  return {
    id,
    title: record.published?.title || record.title,
    date: record.published?.date || record.date,
    time: record.published?.time || record.time,
    timing: eventTiming(record.published || record),
    venue: { name: venue?.name || '', address: venue?.address || '' },
    theme: {
      background: design?.background || '#141936',
      accent: design?.accent || '#e5c47b',
      font: design?.font || 'classic',
      fontData: design?.font === 'custom' ? design.fontData : undefined,
      poster: design?.poster,
      photoPosition: design?.photoPosition,
    },
  }
}
const tokenHash = (token) => createHash('sha256').update(token).digest('hex')
function linkExpiration(event) {
  const parsedDate = event?.date && /^\d{4}-\d{2}-\d{2}$/.test(event.date) ? Date.parse(event.date + 'T23:59:59Z') : 0
  const concertDate = Number.isFinite(parsedDate) ? parsedDate : 0
  return Math.min(Math.max(Date.now() + 180 * 86400000, concertDate + 7 * 86400000), Date.now() + 730 * 86400000)
}
function createTicketLink(event, reservationId, seatId) {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = linkExpiration(event)
  db.prepare('INSERT INTO ticket_links (token_hash,event_id,reservation_id,expires_at,seat_id) VALUES (?,?,?,?,?)').run(tokenHash(token), event.id, reservationId, expiresAt, seatId)
  return { token, link: new URL('/invitation.html#token=' + token, siteOrigin).href }
}
function seatInvitation(record, index) {
  const place = record.places[index]
  const ordinal = record.seatOrdinals?.[place.id] ?? index + 1
  return { id: record.id + '-' + ordinal, bookingId: record.id, guest: record.guest, places: [place] }
}
const CANCELLATION_LINK_TTL = 30 * 60_000
function createBookingLink(event, reservationId, expiresAt = linkExpiration(event)) {
  const token = randomBytes(32).toString('base64url')
  db.prepare('INSERT INTO booking_links VALUES (?,?,?,?)').run(tokenHash(token), event.id, reservationId, expiresAt)
  return { token, link: new URL('/manage-booking.html#token=' + token, siteOrigin).href }
}
function createInvitationLinks(event, record) {
  const { token: manageToken, link: manageLink } = createBookingLink(event, record.id)
  return record.places.map((place, index) => ({
    ...createTicketLink(event, record.id, place.id), event, record: seatInvitation(record, index), manageToken, manageLink,
  }))
}
function issueInvitations(event, record) {
  return transaction(() => createInvitationLinks(event, record))
}
function revokeInvitations(entries) {
  const removeTicket = db.prepare('DELETE FROM ticket_links WHERE token_hash=?')
  const removeBooking = db.prepare('DELETE FROM booking_links WHERE token_hash=?')
  transaction(() => {
    for (const { token } of entries) removeTicket.run(tokenHash(token))
    for (const token of new Set(entries.map(entry => entry.manageToken))) removeBooking.run(tokenHash(token))
  })
}
// Caller holds the transaction. Only erase dependencies of an existing
// reservation belonging to the requested event, never a different booking.
function deleteReservation(eventId, reservationId) {
  const row = db.prepare('SELECT id FROM reservations WHERE event_id=? AND id=?').get(eventId,reservationId)
  if (!row) return false
  for (const table of ['ticket_links','booking_links','cancellation_mail_jobs','checkout_mail_jobs','invitation_email_checks'])
    db.prepare('DELETE FROM '+table+' WHERE reservation_id=?').run(reservationId)
  const pending = db.prepare('SELECT hold_token FROM pending_invitations WHERE id=? AND event_id=?').get(reservationId,eventId)
  if (pending) db.prepare('DELETE FROM seat_holds WHERE event_id=? AND token=?').run(eventId,pending.hold_token)
  db.prepare('DELETE FROM pending_invitations WHERE id=? AND event_id=?').run(reservationId,eventId)
  db.prepare("DELETE FROM personal_data_consents WHERE purpose='viewer' AND reference_id=?").run(reservationId)
  db.prepare('DELETE FROM reservations WHERE id=? AND event_id=?').run(reservationId,eventId)
  return true
}
function manageBooking(access, ids) {
  const event = ticketEvent(access.event_id)
  if (!event) return null
  const { event_id: eventId, reservation_id: reservationId } = access
  const row = db.prepare('SELECT value FROM reservations WHERE id=? AND event_id=?').get(reservationId, eventId)
  const record = row && JSON.parse(row.value)
  let places = record?.places || []
  let cancelled = []
  if (ids && places.length) {
    const selected = new Set(ids)
    cancelled = places.filter(place => selected.has(place.id))
    if (cancelled.length) {
      const seatOrdinals = record.seatOrdinals ?? Object.fromEntries(places.map((place, index) => [place.id, index + 1]))
      places = places.filter(place => !selected.has(place.id))
      if (places.length) {
        db.prepare('UPDATE reservations SET value=? WHERE id=? AND event_id=?').run(JSON.stringify({ ...record, places, seatOrdinals }), reservationId, eventId)
        const remove = db.prepare('DELETE FROM ticket_links WHERE event_id=? AND reservation_id=? AND seat_id=?')
        for (const place of cancelled) remove.run(eventId, reservationId, place.id)
      } else {
        deleteReservation(eventId, reservationId)
      }
    }
  }
  return { event: { id: event.id, title: event.title, date: event.date, time: event.time, venue: event.venue, timing: event.timing }, places, cancelled }
}
function setMailStatus(eventId, reservationId, status) {
  const row = db.prepare('SELECT value FROM reservations WHERE event_id=? AND id=?').get(eventId, reservationId)
  if (!row) return
  const record = JSON.parse(row.value)
  record.mailStatus = status
  if (status === 'sent') record.mailSentAt = new Date().toISOString()
  db.prepare('UPDATE reservations SET value=? WHERE event_id=? AND id=?').run(JSON.stringify(record), eventId, reservationId)
}
const send = (res, status, value, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
  res.end(JSON.stringify(value))
}
const fail = (res, status, error) => send(res, status, { error })
class PublicHttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const workspaceBodyLimit = 25_000_000
const bulkSeatBodyLimit = 1_000_000
const smallBodyLimit = 4096
const bodyTooLarge = () => new PublicHttpError(413, 'Слишком большой запрос.')

async function body(req, maxBytes) {
  if (Number(req.headers['content-length']) > maxBytes) throw bodyTooLarge()
  let size = 0
  const chunks = []
  // Return a JSON error even for bodies sent without a Content-Length.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxBytes) throw bodyTooLarge()
    chunks.push(chunk)
  }
  let value
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new PublicHttpError(400, 'Некорректный JSON.') }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new PublicHttpError(400, 'Ожидается JSON-объект.')
  return value
}
function authenticated(req) {
  if (adminAuth.authenticated(req)) return true
  if (authMode === 'accounts') return false
  const token = sessionToken(req)
  const expiry = token && sessions.get(token)
  if (!expiry || expiry <= Date.now()) { if (token) sessions.delete(token); return false }
  return true
}
let rateLimitChecks = 0
function limited(scope, key, max, windowMs) {
  return transaction(() => consumeRateLimit(scope, key, max, windowMs))
}
function consumeRateLimit(scope, key, max, windowMs) {
  const now = Date.now()
  const keyHash = tokenHash(scope + '\0' + key)
  if (++rateLimitChecks % 100 === 0) db.prepare('DELETE FROM rate_limits WHERE at<?').run(now - 1800000)
  const count = db.prepare('SELECT COUNT(*) AS count FROM rate_limits WHERE scope=? AND key_hash=? AND at>?').get(scope, keyHash, now - windowMs).count
  if (count >= max) return true
  db.prepare('INSERT INTO rate_limits (scope,key_hash,at) VALUES (?,?,?)').run(scope, keyHash, now)
  return false
}
function rateLimitWait(scope, key, max, windowMs) {
  const now = Date.now()
  const rows = db.prepare('SELECT at FROM rate_limits WHERE scope=? AND key_hash=? AND at>? ORDER BY at DESC LIMIT ?').all(scope, tokenHash(scope + '\0' + key), now - windowMs, max)
  return rows.length >= max ? Math.max(1, Math.ceil((rows[max - 1].at + windowMs - now) / 1000)) : 0
}
function consumeMailQuotas(limits) {
  const wait = Math.max(...limits.map(args => rateLimitWait(...args)))
  if (!wait) for (const args of limits) consumeRateLimit(...args)
  return wait
}
function mailThrottled(res, wait, error = 'Слишком много запросов. Повторите позже.') {
  return send(res, 429, { error, retryAfter: wait }, { 'Retry-After': String(wait) })
}
function clearLimit(scope, key) { db.prepare('DELETE FROM rate_limits WHERE scope=? AND key_hash=?').run(scope, tokenHash(scope + '\0' + key)) }
function transaction(action) {
  db.exec('BEGIN IMMEDIATE')
  try { const result = action(); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error }
}
const HOLD_IDLE = 180_000
const HOLD_MAX = 600_000
const heldSeats = (eventId, now = Date.now()) => db.prepare(
  'SELECT seat_id AS id, token FROM seat_holds WHERE event_id=? AND expires_at>?'
).all(eventId, now)
const deleteHold = (token) => db.prepare('DELETE FROM seat_holds WHERE token=?').run(token)
const validHoldToken = (token) => typeof token === 'string' && /^[a-f0-9]{48}$/.test(token)
const validVerificationToken = (token) => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)
const proxyAddress = clientAddressResolver(process.env.CADDY_CLIENT_IP_PROXY)
const { requestIp } = proxyAddress

function createHold({ eventId, layout, seats }, ip, fixed = false) {
  if (typeof eventId !== 'string' || !Array.isArray(seats) || seats.length < 1 || seats.length > 4 ||
      seats.some(id => typeof id !== 'string') || new Set(seats).size !== seats.length) return { result: 'layout' }
  const now = Date.now()
  const owner = tokenHash('seat-hold\0' + ip)
  db.prepare('DELETE FROM seat_holds WHERE expires_at<=?').run(now)
  if (db.prepare('SELECT COUNT(DISTINCT token) AS count FROM seat_holds WHERE owner_ip=?').get(owner).count >= 8) return { result: 'limit' }
  const event = publishedEvent(eventId)
  if (!event || !event.venue || layoutKey(event.venue) !== layout) return { result: 'layout' }
  const deadline = Math.min(now + HOLD_MAX, bookingClosesAt(event))
  if (deadline <= now) return closedInvitation
  const valid = seatMap(event.venue)
  if (seats.some(id => !valid.has(id))) return { result: 'layout' }
  const unavailable = new Set([
    ...rowsByEvent('reservations', eventId).flatMap(row => row.places.map(place => place.id)),
    ...rowsByEvent('blocks', eventId).map(row => row.id),
    ...heldSeats(eventId, now).map(row => row.id),
  ])
  const conflicts = seats.filter(id => unavailable.has(id))
  if (conflicts.length) return { result: 'taken', conflicts }
  const token = randomBytes(24).toString('hex')
  const insert = db.prepare('INSERT INTO seat_holds VALUES (?,?,?,?,?,?)')
  const expiresAt = fixed ? deadline : Math.min(now + HOLD_IDLE, deadline)
  for (const id of seats) insert.run(eventId, id, token, expiresAt, deadline, owner)
  return { result: 'held', token, remainingMs: expiresAt - now, expiresAt }
}

const pendingById = id => db.prepare('SELECT * FROM pending_invitations WHERE id=?').get(id)
const expiredInvitation = { result: 'expired' }
const closedInvitation = { result: 'closed' }
function pendingState(row) {
  if (!row) return expiredInvitation
  if (row.issued) {
    const saved = db.prepare('SELECT value FROM reservations WHERE id=? AND event_id=?').get(row.id, row.event_id)
    if (!saved) return expiredInvitation
    const { id, guest, places, mailStatus, seatOrdinals } = JSON.parse(saved.value)
    const queued = Boolean(db.prepare('SELECT 1 FROM checkout_mail_jobs WHERE reservation_id=?').get(id))
    return { result: 'saved', ticket: { id, guest, places, ...(seatOrdinals ? { seatOrdinals } : {}) }, emailSent: mailStatus === 'sent',
      mailDelivery: mailStatus === 'sent' ? 'accepted' : queued ? 'pending' : 'failed' }
  }
  const now = Date.now()
  const closesAt = bookingClosesAt(publishedEvent(row.event_id))
  if (closesAt <= now) return closedInvitation
  const deadline = Math.min(row.expires_at, closesAt)
  const { email, places } = JSON.parse(row.value)
  if (deadline <= now || heldSeats(row.event_id, now).filter(seat => seat.token === row.hold_token).length !== places.length) {
    return expiredInvitation
  }
  return { result: 'pending', email, places, remainingMs: deadline - now,
    resendInMs: Math.max(0, row.resend_after - now), codeSent: Boolean(row.code_hash && row.code_expires_at > now),
    sending: row.send_lease > now, codeMailAccepted: row.code_mail_accepted == null
      ? Boolean(row.code_hash && row.code_expires_at > now) : row.code_mail_accepted === 1 }
}

async function sendPendingCode(id, token, ip, requestId) {
  const send = transaction(() => {
    const row = pendingById(id)
    const state = pendingState(row)
    if (state.result !== 'pending' || state.resendInMs || state.sending) return null
    if (row.attempts >= 5 || consumeRateLimit('invitation-code-ip', ip, 20, 900000) ||
        consumeRateLimit('invitation-code-booking', id, 5, 900000) ||
        consumeRateLimit('invitation-code-address', state.email, 5, 900000)) {
      return { error: 'Слишком много попыток. Попробуйте позже.' }
    }
    let code, digest
    do {
      code = String(randomInt(1000000)).padStart(6, '0')
      digest = tokenHash(token + ':' + code + ':' + state.email)
    } while (digest === row.code_hash)
    const now = Date.now()
    const lease = now + 60_000
    // Persist only the digest before SMTP. A code received just before a crash
    // is still usable, even if SMTP acceptance was not recorded.
    db.prepare('UPDATE pending_invitations SET send_lease=?,code_hash=?,code_expires_at=expires_at,resend_after=?,code_mail_accepted=0 WHERE id=?')
      .run(lease, digest, lease, id)
    return { ...state, code, lease }
  })
  if (send?.error) return { ...pendingState(pendingById(id)), error: send.error }
  if (!send) return pendingState(pendingById(id))
  try {
    await sendEmailVerificationCode(send.email, send.code, { purpose: 'checkout' })
    db.prepare('UPDATE pending_invitations SET code_mail_accepted=1,resend_after=?,send_lease=0 WHERE id=? AND send_lease=? AND issued=0')
      .run(Date.now() + 60000, id, send.lease)
    return pendingState(pendingById(id))
  } catch (error) {
    logMailFailure('checkout_verification', error, requestId)
    db.prepare('UPDATE pending_invitations SET send_lease=0,resend_after=0 WHERE id=? AND send_lease=? AND issued=0')
      .run(id, send.lease)
    return { ...pendingState(pendingById(id)), error: 'Не удалось отправить код. Попробуйте отправить его ещё раз.' }
  }
}

const checkoutMailLease = 90_000
const checkoutMailMaxAttempts = 3
const checkoutMailBackoff = [15_000, 60_000]

function finishCheckoutMail(id, eventId, status) {
  setMailStatus(eventId, id, status)
  db.prepare('DELETE FROM checkout_mail_jobs WHERE reservation_id=?').run(id)
}

async function deliverCheckoutMail(id, requestId) {
  const claimed = transaction(() => {
    const job = db.prepare(`SELECT j.*, r.event_id, r.value FROM checkout_mail_jobs j
      JOIN reservations r ON r.id=j.reservation_id WHERE j.reservation_id=?`).get(id)
    const now = Date.now()
    if (!job || job.lease_until > now || (job.next_at > now && job.expires_at > now)) return
    const record = JSON.parse(job.value)
    const event = publishedEvent(job.event_id)
    if (record.mailStatus === 'sent' || !event || !record.places.length || job.expires_at <= now ||
        job.attempts >= checkoutMailMaxAttempts) {
      finishCheckoutMail(id, job.event_id, record.mailStatus === 'sent' ? 'sent' : 'failed')
      return
    }
    const attempt = job.attempts + 1
    db.prepare('UPDATE checkout_mail_jobs SET attempts=?,lease_until=? WHERE reservation_id=?')
      .run(attempt, now + checkoutMailLease, id)
    // Mint links only for current seats. Keep earlier links valid if SMTP accepted a message
    // just before a crash. Never store plaintext invitation tokens in the mail queue.
    return { eventId: event.id, email: record.email, entries: createInvitationLinks(event, record),
      attempt, messageId: '<checkout-' + job.message_key + '@' + new URL(siteOrigin).hostname + '>' }
  })
  if (!claimed) return
  let accepted = false
  try {
    await sendTicketMail(claimed.email, claimed.entries, false, { messageId: claimed.messageId })
    accepted = true
  } catch (error) {
    logMailFailure('invitation_delivery', error, requestId)
  }
  transaction(() => {
    const job = db.prepare('SELECT attempts FROM checkout_mail_jobs WHERE reservation_id=?').get(id)
    if (!job || job.attempts !== claimed.attempt) return
    if (accepted || claimed.attempt === checkoutMailMaxAttempts) {
      finishCheckoutMail(id, claimed.eventId, accepted ? 'sent' : 'failed')
    } else {
      db.prepare('UPDATE checkout_mail_jobs SET next_at=?,lease_until=0 WHERE reservation_id=?')
        .run(Date.now() + checkoutMailBackoff[claimed.attempt - 1], id)
    }
  })
}

async function processCheckoutMailQueue() {
  const now = Date.now()
  const job = db.prepare(`SELECT reservation_id FROM checkout_mail_jobs WHERE lease_until<=?
    AND (next_at<=? OR expires_at<=?) ORDER BY next_at LIMIT 1`).get(now, now, now)
  if (job) await deliverCheckoutMail(job.reservation_id, randomUUID())
}

async function confirmPendingInvitation(id, token, code, requestId) {
  const outcome = transaction(() => {
    const row = pendingById(id)
    const state = pendingState(row)
    if (state.result !== 'pending') return state
    if (row.attempts >= 5) return { ...state, error: 'Слишком много попыток. Выберите места заново после освобождения.' }
    if (!state.codeSent) return { ...state, error: 'Код больше не действует. Запросите новый.' }
    const digest = tokenHash(token + ':' + code + ':' + state.email)
    if (!timingSafeEqual(Buffer.from(digest), Buffer.from(row.code_hash))) {
      db.prepare('UPDATE pending_invitations SET attempts=attempts+1 WHERE id=?').run(id)
      return { ...state, error: 'Код не подошёл. Проверьте цифры из письма.' }
    }
    const event = publishedEvent(row.event_id)
    if (bookingClosesAt(event) <= Date.now()) return closedInvitation
    const ids = new Set(state.places.map(place => place.id))
    const blocked = rowsByEvent('blocks', row.event_id)
    const taken = rowsByEvent('reservations', row.event_id)
    const seats = event?.venue && seatMap(event.venue)
    if (!seats || layoutKey(event.venue) !== row.layout || state.places.some(place => !sameSeat(place, seats.get(place.id))) ||
        blocked.some(place => ids.has(place.id)) ||
        taken.some(record => record.id === id || record.places.some(place => ids.has(place.id)))) {
      deleteHold(row.hold_token)
      return expiredInvitation
    }
    const record = { ...JSON.parse(row.value), emailVerified: true, mailStatus: 'pending' }
    db.prepare('DELETE FROM booking_links WHERE reservation_id=?').run(id)
    db.prepare('INSERT INTO reservations (id,event_id,value) VALUES (?,?,?)').run(id, row.event_id, JSON.stringify(record))
    const now = Date.now()
    db.prepare('INSERT INTO checkout_mail_jobs (reservation_id,message_key,expires_at,next_at) VALUES (?,?,?,?)')
      .run(id, randomUUID(), now + 600_000, now)
    db.prepare('UPDATE pending_invitations SET issued=1,code_hash=NULL,send_lease=0 WHERE id=?').run(id)
    deleteHold(row.hold_token)
    return { queued: true }
  })
  if (!outcome.queued) return outcome
  if (mailEnabled) await deliverCheckoutMail(id, requestId)
  return pendingState(pendingById(id))
}

const cancellationMailboxHash = (address) => tokenHash('cancellation-mailbox\0' + address)

async function processCancellationMailQueue() {
  if (!db.prepare('SELECT 1 FROM cancellation_mail_jobs LIMIT 1').get()) return
  const claimed = transaction(() => {
    const now = Date.now()
    db.prepare('DELETE FROM cancellation_mail_jobs WHERE created_at<=?').run(now - 300_000)
    const job = db.prepare('SELECT * FROM cancellation_mail_jobs ORDER BY created_at LIMIT 1').get()
    if (!job) return
    // Claim once: requesting another link is always available subject to the same quotas.
    // Avoid a duplicate cancellation email after an ambiguous SMTP result.
    db.prepare('DELETE FROM cancellation_mail_jobs WHERE id=?').run(job.id)
    const row = db.prepare('SELECT value FROM reservations WHERE id=? AND event_id=?')
      .get(job.reservation_id, job.event_id)
    if (!row) return
    const record = JSON.parse(row.value)
    const address = normalizeMailbox(record.email)
    if (!address || record.emailVerified === false || !record.places?.length ||
        cancellationMailboxHash(address) !== job.mailbox_hash) return
    const event = ticketEvent(job.event_id)
    if (!event) return
    const access = createBookingLink(event, job.reservation_id, now + CANCELLATION_LINK_TTL)
    return { address, event, link: access.link, id: job.id }
  })
  if (!claimed) return
  try {
    await sendCancellationMail(claimed.address, claimed.event, claimed.link)
  } catch (error) {
    // An SMTP error may follow acceptance. Keep the 30-minute link usable if it arrives.
    logMailFailure('cancellation_link', error, claimed.id)
  }
}

function renewHold(token) {
  return transaction(() => {
    const now = Date.now()
    const hold = db.prepare('SELECT event_id, deadline FROM seat_holds WHERE token=? AND expires_at>? LIMIT 1').get(token, now)
    if (!hold) return { result: 'expired' }
    const deadline = Math.min(hold.deadline, bookingClosesAt(publishedEvent(hold.event_id)))
    if (deadline <= now) return closedInvitation
    const expires = Math.min(now + HOLD_IDLE, deadline)
    db.prepare('UPDATE seat_holds SET expires_at=?, deadline=? WHERE token=?').run(expires, deadline, token)
    return { result: 'held', remainingMs: expires - now, canExtend: expires < deadline }
  })
}
const invalidPosterMessage = 'Загрузите афишу в формате JPG, PNG или WebP с разрешением до 4096 × 4096.'
async function validateWorkspace(workspace, previous) {
  if (!workspace || !Array.isArray(workspace.events) || !Array.isArray(workspace.venues) || !workspace.venues.length || !workspace.events.length) throw new PublicHttpError(400, 'Некорректные данные событий или площадок.')
  if (workspace.events.length > 100 || workspace.venues.length > 100) throw new PublicHttpError(400, 'Слишком много событий или площадок.')
  if (workspace.events.some((event) => !event || typeof event.id !== 'string' || !event.id || typeof event.title !== 'string') || workspace.venues.some((venue) => !venue || typeof venue.id !== 'string' || !venue.id || !Array.isArray(venue.sections))) throw new PublicHttpError(400, 'Некорректная структура данных.')
  if (new Set(workspace.events.map(event => event.id)).size !== workspace.events.length)
    throw new PublicHttpError(400, 'Идентификаторы событий должны быть уникальными.')
  if (new Set(workspace.venues.map(venue => venue.id)).size !== workspace.venues.length)
    throw new PublicHttpError(400, 'Идентификаторы площадок должны быть уникальными.')
  const previousEvents = new Map(previous?.events.map(event => [event.id, event]))
  const posters = new Set()
  for (const event of workspace.events) {
    const old = previousEvents.get(event.id)
    for (const [version, before] of [[event, old], [event.published, old?.published]]) {
      if (!version) continue
      // An existing unsupported value is hidden by the renderer. Permit unrelated
      // edits until the organizer replaces it, without allowing it on new versions.
      for (const [value, oldValue, validate, message] of [
        [version.contacts?.venueVk, before?.contacts?.venueVk, vkContactUrl, 'Укажите ссылку ВКонтакте на vk.com или vk.ru.'],
        [version.contacts?.ensembleVk, before?.contacts?.ensembleVk, vkContactUrl, 'Укажите ссылку ВКонтакте на vk.com или vk.ru.'],
        [version.theme?.fontData, before?.theme?.fontData, eventFontData, 'Загрузите шрифт WOFF2, WOFF, TTF или OTF размером до 1,5 МБ.'],
      ]) {
        if (value != null && value !== '' && value !== oldValue && !validate(value)) throw new PublicHttpError(400, message)
      }
      const poster = version.theme?.poster
      if (poster != null && poster !== '' && poster !== before?.theme?.poster) {
        if (!eventPosterData(poster)) throw new PublicHttpError(400, invalidPosterMessage)
        posters.add(poster)
      }
      const error = eventEndError(version, eventTimeZone)
      if (error) throw new PublicHttpError(400, error[1])
    }
  }
  for (const poster of posters) {
    const comma = poster.indexOf(',')
    const format = poster.slice('data:image/'.length, poster.indexOf(';')).toLowerCase()
    const bytes = Buffer.from(poster.slice(comma + 1), 'base64')
    let info
    try { info = await sharp(bytes, { limitInputPixels: 4096 * 4096 }).metadata() } catch {
      throw new PublicHttpError(400, invalidPosterMessage)
    }
    if (!info || info.format !== format || !info.width || !info.height ||
        info.width > 4096 || info.height > 4096 || (info.pages || 1) !== 1) {
      throw new PublicHttpError(400, invalidPosterMessage)
    }
  }
}
const layoutConflictMessage = 'Не удалось опубликовать схему зала. Сохраните места, на которые оформлены приглашения, которые удерживают зрители или которые закрыты организатором, и повторите публикацию.'
const invalidLayoutMessage = 'Проверьте опубликованную схему зала: секторы, ряды и места должны быть корректными и уникальными.'
const maxLayoutConflicts = 8

function checkPublication(current, workspace, now) {
  const previous = new Map(current.events.map(event => [event.id, event.published?.venue]))
  const next = new Map(workspace.events.map(event => [event.id, event.published?.venue]))
  const changes = []
  const conflicts = new Map()
  for (const [id, before] of previous) {
    const after = next.get(id)
    if (JSON.stringify(before) === JSON.stringify(after) && next.has(id)) continue
    const { previous: seats, preserves } = compareLayouts(before, after)
    const addConflict = (seatId, reason, place = seats.get(seatId)) => {
      const key = JSON.stringify([id, reason, seatId])
      if (conflicts.has(key)) return
      conflicts.set(key, {
        reason,
        ...(place && { sector: String(place.section).slice(0, 100), row: String(place.row).slice(0, 40), number: String(place.number).slice(0, 20) }),
      })
    }
    for (const booking of rowsByEvent('reservations', id)) {
      for (const place of booking.places) {
        if (!preserves(place.id) || !sameSeat(place, seats.get(place.id))) addConflict(place.id, 'booked')
      }
    }
    for (const place of rowsByEvent('blocks', id)) {
      if (!preserves(place.id)) addConflict(place.id, 'blocked')
    }
    for (const hold of heldSeats(id, now)) {
      if (!preserves(hold.id)) addConflict(hold.id, 'held')
    }
    if (before && after && seats.size) {
      const oldLayout = layoutKey(before)
      const newLayout = layoutKey(after)
      if (oldLayout !== newLayout) changes.push({ id, oldLayout, newLayout })
    }
  }
  return { changes, conflicts: [...conflicts.values()] }
}

function validatePublishedLayouts(workspace, current) {
  const previous = new Map(current?.events.map(event => [event.id, event.published?.venue]))
  for (const event of workspace.events) {
    const published = event.published
    if (!published) continue
    if (published.id !== event.id || !published.venue || (JSON.stringify(previous.get(event.id)) !== JSON.stringify(published.venue) &&
        !publishedLayoutIsValid(published.venue))) throw new PublicHttpError(400, invalidLayoutMessage)
  }
}

function validateBackupPlaces(workspace, bookings, blocks) {
  const events = new Map(workspace.events.map(event => [event.id, event.published ? seatMap(event.published.venue) : null]))
  const bookingIds = new Set()
  const usedByEvent = new Map()
  const count = { bookings: 0, seats: 0, blocks: 0 }
  for (const [groups, isBooking] of [[bookings, true], [blocks, false]]) {
    for (const [id, records] of Object.entries(groups)) {
      const seats = events.get(id)
      const used = usedByEvent.get(id) || new Set()
      usedByEvent.set(id, used)
      if (!events.has(id) || !Array.isArray(records) || records.some(record => {
        if (!record || typeof record.id !== 'string' || !record.id) return true
        if (isBooking && bookingIds.has(record.id)) return true
        if (isBooking) bookingIds.add(record.id)
        const places = isBooking ? record.places : [record]
        if (!Array.isArray(places) || !places.length || places.length > 4) return true
        for (const place of places) {
          if (!sameSeat(place, seats?.get(place?.id)) || used.has(place.id)) return true
          used.add(place.id)
        }
        if (isBooking) { count.bookings++; count.seats += places.length }
        else count.blocks++
        return false
      })) throw new PublicHttpError(400, 'В JSON есть повторяющиеся или некорректные места и брони.')
    }
  }
  return count
}

const importPreviewKey = randomBytes(32)
const importPreviewTtl = 5 * 60_000
const importConflict = {
  code: 'HALL_IMPORT_CONFLICT',
  error: 'Импорт не выполнен: есть оформленные приглашения или удерживаемые места. Используйте отдельную пустую базу для восстановления.',
}
const importPreviewRequired = {
  code: 'IMPORT_PREVIEW_REQUIRED',
  error: 'Подтверждение устарело или данные изменились. Обновите кабинет, выберите JSON заново и проверьте изменения.',
}
function importStateFingerprint(revision) {
  const digest = createHash('sha256').update(String(revision))
  for (const { event_id, seat_id, value } of db.prepare('SELECT event_id, seat_id, value FROM blocks ORDER BY event_id, seat_id').iterate()) {
    digest.update(JSON.stringify([event_id, seat_id, value]) + '\n')
  }
  return digest.digest('hex')
}
const importPreviewMac = (session, expires, fileDigest, stateDigest) => createHmac('sha256', importPreviewKey)
  .update(JSON.stringify([session, expires, fileDigest, stateDigest])).digest('hex')
function matchesImportPreview(token, session, fileDigest, stateDigest, now) {
  if (typeof token !== 'string' || !/^\d{13}\.[a-f0-9]{64}$/.test(token)) return false
  const [expires, signature] = token.split('.')
  if (Number(expires) <= now) return false
  const expected = importPreviewMac(session, Number(expires), fileDigest, stateDigest)
  return timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'))
}

function publicState(params) {
  const { workspace, revision } = readWorkspace()
  const now = Date.now()
  const events = workspace.events.filter((event) => event.published).map((event) => ({
    id: event.id,
    published: { ...event.published, timing: eventTiming(event.published, now), bookingClosesInMs: bookingClosesAt(event.published) - now },
  }))
  const publishedIds = new Set(events.map((event) => event.id))
  const venues = [...new Map(events.filter((event) => event.published.venue).map((event) => [event.published.venue.id, event.published.venue])).values()]
  const activeEventId = publishedIds.has(workspace.activeEventId) ? workspace.activeEventId : null
  const hallOnly = params?.get('occupancy') === 'hall'
  const hallId = hallOnly ? (params.get('event') || activeEventId) : null
  const visibleByEvent = (table, project) => {
    if (hallOnly) {
      // Only a published event can contribute attendance data to a public response.
      if (!publishedIds.has(hallId)) return {}
      const rows = rowsByEvent(table, hallId)
      return rows.length ? Object.fromEntries([[hallId, rows.map(project)]]) : {}
    }
    return Object.fromEntries(Object.entries(allByEvent(table))
      .filter(([id]) => publishedIds.has(id))
      .map(([id, rows]) => [id, rows.map(project)]))
  }
  return {
    revision,
    mailEnabled,
    eventTimeZone,
    workspace: { activeEventId, venues, events },
    reservations: visibleByEvent('reservations', (row) => ({ id: row.id, places: row.places })),
    blocks: visibleByEvent('blocks', ({ id, section, row, number }) => ({ id, section, row, number })),
  }
}
function archivedEventTotals() {
  const ids = new Set(readWorkspace().workspace.events.map(event => event.id))
  return Object.fromEntries(db.prepare('SELECT event_id,reservation_count,invitation_count FROM archived_event_totals').all()
    .filter(row => ids.has(row.event_id))
    .map(row => [row.event_id,{reservations:row.reservation_count,invitations:row.invitation_count}]))
}
function adminState() { return { ...readWorkspace(), eventTimeZone, reservations: allByEvent('reservations'), blocks: allByEvent('blocks'), archivedEventTotals: archivedEventTotals() } }

export const server = createServer(async (req, res) => {
  const correlationId = randomUUID()
  let path
  try {
    const url = new URL(req.url, siteOrigin)
    path = url.pathname
    if (!path.startsWith('/api/')) return fail(res, 404, 'Не найдено.')
    if (req.method !== 'GET' && req.headers.origin !== siteOrigin) return fail(res, 403, 'Неверный источник запроса.')
    if (path === '/api/health' && req.method === 'GET') return send(res, 200, { ok: true })
    if (path === '/api/support' && req.method === 'POST') {
      if (!mailEnabled) return fail(res, 503, 'Отправка сообщений временно недоступна. Попробуйте позже или откройте страницу «Контакты».')
      const ip = requestIp(req)
      const { name, email, message, page, trap, consent, consentVersion } = (await body(req, smallBodyLimit)) || {}
      if (trap) return send(res, 200, { ok: true })
      const cleanName = typeof name === 'string' ? name.trim() : ''
      const cleanEmail = normalizeMailbox(email)
      const cleanMessage = typeof message === 'string' ? message.trim() : ''
      const cleanPage = typeof page === 'string' ? page.slice(0, 300) : ''
      if (!consents.accepts('support', consent, consentVersion) || cleanName.length < 2 || cleanName.length > 80 || /[\r\n]/.test(cleanName) || !cleanEmail || cleanMessage.length < 1 || cleanMessage.length > 2000) return fail(res, 400, 'Проверьте имя, адрес электронной почты, текст сообщения и согласие.')
      const retryAfter = transaction(() => consumeMailQuotas([
        ['support-ip', ip, 3, 1800000],
        ['support-address', cleanEmail, 3, 1800000],
        ['support-global', 'all', 60, 1800000],
      ]))
      if (retryAfter) return mailThrottled(res, retryAfter, 'Слишком много сообщений.')
      const reference = `KR-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${randomBytes(5).toString('hex').toUpperCase()}`
      consents.record('support', reference)
      try {
        await sendSupportMail({ name: cleanName, email: cleanEmail, message: cleanMessage, page: cleanPage, reference })
      } catch (error) {
        logMailFailure('support_message', error, correlationId)
        return fail(res, 503, 'Не удалось отправить сообщение. Попробуйте позже.')
      }
      let confirmationSent = false
      try {
        await sendSupportConfirmation({ name: cleanName, email: cleanEmail, reference })
        confirmationSent = true
      } catch (error) { logMailFailure('support_confirmation', error, correlationId) }
      return send(res, 200, { ok: true, reference, confirmationSent })
    }
    if (path === '/api/public' && req.method === 'GET') return send(res, 200, publicState(url.searchParams))
    if (path === '/api/public/seats' && req.method === 'GET') {
      const eventId = url.searchParams.get('event')
      const event = publishedEvent(eventId)
      if (!event) return fail(res, 404, 'Событие не найдено.')
      return send(res, 200, {
        eventId,
        timing: eventTiming(event),
        reservations: rowsByEvent('reservations', eventId).map(({ id, places }) => ({ id, places })),
        blocks: [
          ...rowsByEvent('blocks', eventId).map(({ id, section, row, number }) => ({ id, section, row, number })),
          ...heldSeats(eventId).map(({ id }) => ({ id, held: true })),
        ],
      })
    }
    if (path === '/api/holds' && ['POST', 'PATCH', 'DELETE'].includes(req.method)) {
      const data = await body(req, 16_384)
      if (!data || typeof data !== 'object') return fail(res, 400, 'Некорректный запрос.')
      if (req.method === 'POST') {
        const ip = requestIp(req)
        if (limited('seat-hold', ip, 24, 600000)) return fail(res, 429, 'Слишком много попыток. Попробуйте позже.')
        return send(res, 200, transaction(() => createHold(data, ip)))
      }
      if (!validHoldToken(data.token)) return fail(res, 400, 'Некорректное удержание.')
      if (req.method === 'PATCH') return send(res, 200, renewHold(data.token))
      deleteHold(data.token)
      return send(res, 200, { ok: true })
    }
    const handledAuth = path === '/api/login' || path === '/api/logout' || path.startsWith('/api/organizer/')
      ? await adminAuth.handle(path, req, res, correlationId) : false
    if (handledAuth === true) return
    if (path === '/api/login' && req.method === 'POST' && passwordHash) {
      const ip = requestIp(req)
      if (limited('login', ip, 8, 600000)) return fail(res, 429, 'Слишком много попыток входа. Подождите и попробуйте позже.')
      const { password: supplied } = handledAuth?.legacy || await body(req, smallBodyLimit)
      if (typeof supplied !== 'string' || Buffer.byteLength(supplied, 'utf8') > maxPasswordBytes)
        return fail(res, 400, 'Проверьте пароль и попробуйте ещё раз.')
      const digest = scryptSync(supplied, passwordSalt, 32)
      if (!timingSafeEqual(digest, passwordHash)) return fail(res, 401, 'Пароль не подошёл. Проверьте раскладку и попробуйте ещё раз.')
      clearLimit('login', ip)
      const token = randomBytes(32).toString('hex')
      const now = Date.now()
      pruneSessions(now)
      const previous = sessionToken(req)
      if (previous) sessions.delete(previous)
      if (sessions.size >= adminSessionCap) sessions.delete(sessions.keys().next().value)
      sessions.set(token, now + adminSessionSeconds * 1000)
      return send(res, 200, { ok: true }, { 'Set-Cookie': [sessionCookie(token, adminSessionSeconds), adminAuth.clear(req)] })
    }
    if (path === '/api/bookings' && req.method === 'POST') {
      const ip = requestIp(req)
      const { eventId, layout, ticket, trap, consent, consentVersion } = await body(req, 16_384)
      const isAdmin = authenticated(req) && consent !== true
      const namePart = (value, optional = false) => typeof value === 'string' && (optional && !value || /^[\p{L}][\p{L} '-]{1,49}$/u.test(value))
      const hasIdentity = namePart(ticket?.lastName) && namePart(ticket?.firstName) && namePart(ticket?.middleName, true)
      const guest = hasIdentity ? [ticket.lastName, ticket.firstName, ticket.middleName].filter(Boolean).join(' ') : ticket?.guest
      const phone = typeof ticket?.phone === 'string' ? ticket.phone.trim() : ''
      const email = normalizeMailbox(ticket?.email)
      if (isAdmin && hasIdentity && ticket.email && !email) return fail(res, 400, 'Проверьте адрес электронной почты.')
      const validContact = /^\+?[0-9 ()-]{10,35}$/.test(phone) && /^\d{10,15}$/.test(phone.replace(/\D/g, '')) && Boolean(email)
      if ((!isAdmin && (!consents.accepts('viewer', consent, consentVersion) || !hasIdentity || !validContact)) || trap || !ticket || typeof ticket.id !== 'string' || !/^[A-Za-z0-9_-]{10,64}$/.test(ticket.id) || !/^[\p{L} .'-]{2,160}$/u.test(guest || '') || !Array.isArray(ticket.places) || ticket.places.length < 1 || ticket.places.length > 4) return fail(res, 400, 'Проверьте данные приглашения и согласие.')
      const verificationToken = ticket.emailVerificationToken
      if (!isAdmin) {
        if (bookingClosesAt(publishedEvent(eventId)) <= Date.now()) {
          const previous = validVerificationToken(verificationToken) && pendingById(ticket.id)
          if (previous?.issued && previous.token_hash === tokenHash(verificationToken)) return send(res, 200, pendingState(previous))
          return send(res, 200, closedInvitation)
        }
        if (!mailEnabled) return fail(res, 503, 'Отправка кодов временно недоступна. Попробуйте позже.')
        if (!validVerificationToken(verificationToken)) return fail(res, 400, 'Обновите страницу для подтверждения почты.')
        const { id, lastName, firstName, middleName } = ticket
        const hash = tokenHash(verificationToken)
        const started = transaction(() => {
          const previous = pendingById(id)
          if (previous) return previous.token_hash === hash ? pendingState(previous) : { result: 'taken' }
          // Expired checkout cleanup is handled by the retention sweep.
          if (consumeRateLimit('booking', ip, 8, 600000)) return { result: 'limit' }
          if (db.prepare('SELECT 1 FROM reservations WHERE id=?').get(id)) return { result: 'taken' }
          const seats = ticket.places.map(place => place?.id)
          const hold = createHold({ eventId, layout, seats }, ip, true)
          if (hold.result !== 'held') return hold
          const valid = seatMap(publishedEvent(eventId).venue)
          const record = { id, guest, lastName, firstName, middleName, phone, email, places: seats.map(seat => valid.get(seat)) }
          db.prepare('INSERT INTO pending_invitations (id,token_hash,event_id,layout,hold_token,expires_at,value) VALUES (?,?,?,?,?,?,?)')
            .run(id, hash, eventId, layout, hold.token, hold.expiresAt, JSON.stringify(record))
          consents.record('viewer', id)
          return { result: 'created' }
        })
        return send(res, 200, started.result === 'created' ? await sendPendingCode(id, verificationToken, ip, correlationId) : started)
      }
      if (limited('booking', ip, 8, 600000)) return fail(res, 429, 'Слишком много оформлений. Попробуйте позже.')
      const result = transaction(() => {
        const published = publishedEvent(eventId)
        if (!published || layoutKey(published.venue) !== layout) return 'layout'
        if (getEventStatus(eventTiming(published)) !== 'planned') return 'closed'
        const valid = seatMap(published.venue)
        const ids = ticket.places.map((place) => place?.id)
        if (new Set(ids).size !== ids.length || ids.some((id) => !valid.has(id))) return 'layout'
        const taken = new Set(rowsByEvent('reservations', eventId).flatMap((row) => row.places.map((place) => place.id)))
        if (ids.some((id) => taken.has(id))) return 'taken'
        const blocked = new Set(rowsByEvent('blocks', eventId).map((row) => row.id))
        if (ids.some((id) => blocked.has(id))) return 'blocked'
        const token = validHoldToken(ticket.holdToken) ? ticket.holdToken : null
        const holds = heldSeats(eventId)
        if (holds.some(hold => ids.includes(hold.id) && hold.token !== token)) return 'taken'
        if (token) {
          const own = token ? holds.filter(hold => hold.token === token) : []
          if (own.length !== ids.length || own.some(hold => !ids.includes(hold.id))) return 'expired'
        }
        db.prepare('DELETE FROM booking_links WHERE reservation_id=?').run(ticket.id)
        db.prepare('INSERT INTO reservations (id,event_id,value) VALUES (?,?,?)').run(ticket.id, eventId, JSON.stringify({ id: ticket.id, guest, ...(hasIdentity ? { lastName: ticket.lastName, firstName: ticket.firstName, middleName: ticket.middleName, phone, email, mailStatus: 'unavailable', ...(email && { emailVerified: false }) } : {}), places: ids.map((id) => valid.get(id)) }))
        if (token) deleteHold(token)
        return 'saved'
      })
      return send(res, 200, { result, emailSent: false })
    }
    if (path === '/api/bookings/checkout' && req.method === 'POST') {
      const { id, token, action, code } = (await body(req, smallBodyLimit)) || {}
      const row = typeof id === 'string' && validVerificationToken(token) && pendingById(id)
      if (!row || row.token_hash !== tokenHash(token)) return send(res, 200, expiredInvitation)
      if (action === 'status') return send(res, 200, pendingState(row))
      if (action === 'abandon') {
        if (!row.issued) deleteHold(row.hold_token)
        return send(res, 200, pendingState(row))
      }
      if (action === 'resend' && mailEnabled) return send(res, 200, await sendPendingCode(id, token, requestIp(req), correlationId))
      if (action === 'confirm' && typeof code === 'string' && /^\d{6}$/.test(code)) {
        return send(res, 200, await confirmPendingInvitation(id, token, code, correlationId))
      }
      return fail(res, 400, 'Проверьте данные и попробуйте ещё раз.')
    }
    if (path === '/api/bookings/email-verification' && ['POST', 'PATCH'].includes(req.method)) {
      if (!mailEnabled) return fail(res, 503, 'Отправка писем временно недоступна.')
      const ip = requestIp(req)
      const { bookingId, token, email, code, intent } = (await body(req, smallBodyLimit)) || {}
      const check = typeof bookingId === 'string' && typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)
        ? db.prepare('SELECT * FROM invitation_email_checks WHERE reservation_id=? AND token_hash=? AND expires_at>?').get(bookingId, tokenHash(token), Date.now())
        : null
      if (!check) return fail(res, 404, 'Подтверждение почты недоступно. Обратитесь к организатору.')
      const current = JSON.parse(db.prepare('SELECT value FROM reservations WHERE id=?').get(bookingId).value)
      if (current.emailVerified === true) {
        return send(res, 200, { ok: true, verified: true, emailSent: current.mailStatus === 'sent', pending: current.mailStatus === 'pending' })
      }
      if (req.method === 'POST') {
        const address = normalizeMailbox(email)
        if (!address) return fail(res, 400, 'Проверьте адрес электронной почты.')
        const value = String(randomInt(1000000)).padStart(6, '0')
        const digest = tokenHash(token + ':' + value + ':' + address)
        const now = Date.now()
        const lease = now + 120000
        const decision = transaction(() => {
          const row = db.prepare('SELECT * FROM invitation_email_checks WHERE reservation_id=? AND token_hash=? AND expires_at>?')
            .get(bookingId, tokenHash(token), now)
          if (!row) return { status: 404, error: 'Подтверждение почты недоступно.' }
          const legacyDeadline = row.code_hash ? row.code_expires_at - 540000 : 0
          const retryAfter = Math.ceil((Math.max(row.resend_after, legacyDeadline) - now) / 1000)
          if (retryAfter > 0) return {
            status: 429, error: 'Дождитесь окончания таймера и отправьте код ещё раз.', retryAfter,
            ...(row.code_hash && row.code_expires_at > now && {
              codeEmail: row.email, codeExpiresIn: Math.ceil((row.code_expires_at - now) / 1000),
            }),
          }
          if (row.send_lease > now) return { status: 409, error: 'Код уже отправляется. Подождите немного.' }
          db.prepare('UPDATE invitation_email_checks SET send_lease=? WHERE reservation_id=?').run(lease, bookingId)
          return null
        })
        if (decision) {
          const { status, ...payload } = decision
          if (payload.retryAfter) res.setHeader('Retry-After', String(payload.retryAfter))
          return send(res, status, payload)
        }
        const release = () => db.prepare('UPDATE invitation_email_checks SET send_lease=0 WHERE reservation_id=? AND send_lease=?')
          .run(bookingId, lease)
        try {
          if (limited('invitation-code-ip', ip, 20, 900000) ||
              limited('invitation-code-booking', bookingId, 5, 900000) ||
              limited('invitation-code-address', address, 5, 900000)) {
            release()
            return fail(res, 429, 'Слишком много запросов. Попробуйте позже.')
          }
          await sendEmailVerificationCode(address, value)
          const sentAt = Date.now()
          const updated = db.prepare('UPDATE invitation_email_checks SET email=?,code_hash=?,code_expires_at=?,attempts=0,resend_after=?,send_lease=0 WHERE reservation_id=? AND send_lease=?')
            .run(address, digest, sentAt + 600000, sentAt + 60000, bookingId, lease)
          if (!updated.changes) return fail(res, 409, 'Не удалось продолжить подтверждение. Откройте окно ещё раз.')
          return send(res, 200, { ok: true, retryAfter: 60 })
        } catch (error) {
          logMailFailure('invitation_verification', error, correlationId)
          release()
          return fail(res, 503, 'Не удалось отправить код. Попробуйте ещё раз.')
        }
      }
      if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return fail(res, 400, 'Введите шесть цифр из письма.')
      const forCancellation = intent === 'cancel-invitations'
      const verified = transaction(() => {
        const challenge = db.prepare('SELECT * FROM invitation_email_checks WHERE reservation_id=? AND token_hash=? AND expires_at>?')
          .get(bookingId, tokenHash(token), Date.now())
        if (!challenge?.code_hash || challenge.code_expires_at <= Date.now() || challenge.attempts >= 5) return null
        const digest = tokenHash(token + ':' + code + ':' + challenge.email)
        if (!timingSafeEqual(Buffer.from(digest), Buffer.from(challenge.code_hash))) {
          db.prepare('UPDATE invitation_email_checks SET attempts=attempts+1 WHERE reservation_id=?').run(bookingId)
          return false
        }
        const row = db.prepare('SELECT event_id,value FROM reservations WHERE id=?').get(bookingId)
        const event = row && ticketEvent(row.event_id)
        if (!event) return null
        const record = { ...JSON.parse(row.value), email: challenge.email, emailVerified: true, mailStatus: forCancellation ? 'unavailable' : 'pending' }
        db.prepare('UPDATE reservations SET value=? WHERE id=?').run(JSON.stringify(record), bookingId)
        db.prepare('UPDATE invitation_email_checks SET code_hash=NULL,email=NULL,send_lease=0 WHERE reservation_id=?').run(bookingId)
        if (forCancellation) {
          const access = createBookingLink(event, bookingId, Date.now() + CANCELLATION_LINK_TTL)
          return { cancellationToken: access.token }
        }
        return { record, event }
      })
      if (!verified) return fail(res, 400, verified === false ? 'Код не подошёл. Проверьте цифры из письма.' : 'Код больше не действует. Запросите новый.')
      if (forCancellation) return send(res, 200, { ok: true, verified: true, cancellationToken: verified.cancellationToken })
      const { event, record } = verified
      let entries = []
      try {
        entries = issueInvitations(event, record)
        await sendTicketMail(record.email, entries)
        setMailStatus(event.id, bookingId, 'sent')
        return send(res, 200, { ok: true, emailSent: true })
      } catch (error) {
        revokeInvitations(entries)
        setMailStatus(event.id, bookingId, 'failed')
        logMailFailure('verified_invitation_delivery', error, correlationId)
        return send(res, 200, { ok: true, emailSent: false })
      }
    }
    if (path === '/api/bookings/cancellation-email' && req.method === 'POST') {
      if (!mailEnabled) return fail(res, 503, 'Отправка писем недоступна. Для помощи свяжитесь с организатором.')
      const ip = requestIp(req)
      const { eventId, bookingId, email, trap } = (await body(req, smallBodyLimit)) || {}
      if (trap) return send(res, 200, { ok: true })
      const address = normalizeMailbox(email)
      if (typeof eventId !== 'string' || !eventId || eventId.length > 200 ||
          typeof bookingId !== 'string' || !bookingId || bookingId.length > 200 || !address)
        return fail(res, 400, 'Проверьте адрес электронной почты. Введите его в формате name@example.ru.')
      const retryAfter = transaction(() => {
        const wait = consumeMailQuotas([
          ['cancellation-email-ip', ip, 6, 1800000],
          ['cancellation-email-address', address, 3, 1800000],
          ['cancellation-email-global', 'all', 120, 1800000],
        ])
        if (!wait) db.prepare('INSERT INTO cancellation_mail_jobs VALUES (?,?,?,?,?)')
          .run(correlationId, eventId, bookingId, cancellationMailboxHash(address), Date.now())
        return wait
      })
      if (retryAfter) return mailThrottled(res, retryAfter)
      return send(res, 200, { ok: true })
    }
    if (path === '/api/tickets/recovery' && ['POST', 'PATCH'].includes(req.method)) {
      if (!mailEnabled) return fail(res, 503, 'Отправка кодов сейчас недоступна.')
      const ip = requestIp(req)
      const input = (await body(req, smallBodyLimit)) || {}
      const now = Date.now()
      if (req.method === 'POST') {
        const { eventId, requestId, trap } = input
        if (trap) return send(res, 200, { ok: true })
        const resending = requestId !== undefined
        if (resending && (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(requestId)))
          return fail(res, 410, 'Код больше не действует. Запросите новый.')
        const address = normalizeMailbox(input.email)
        if (!resending) {
          if (!address)
            return fail(res, 400, 'Проверьте адрес электронной почты.')
          if (typeof eventId !== 'string' || !publishedEvent(eventId)) return fail(res, 404, 'Событие недоступно.')
        }
        const token = resending ? requestId : randomBytes(32).toString('base64url')
        const hash = tokenHash(token)
        const delivery = transaction(() => {
          const previous = resending ? db.prepare('SELECT * FROM recovery_challenges WHERE token_hash=? AND expires_at>?').get(hash, now) : null
          if (resending && !previous) return { expired: true }
          if (previous?.resend_after > now) return { wait: Math.ceil((previous.resend_after - now) / 1000) }
          const email = previous?.email ?? address
          if (!normalizeMailbox(email)) return { expired: true }
          const limits = [
            ['recovery-code-ip', ip, 6, 1800000],
            ['recovery-code-address', email, 3, 1800000],
            ['recovery-code-cooldown', email, 1, 60000],
            ['recovery-code-global', 'all', 300, 1800000],
          ]
          const wait = consumeMailQuotas(limits)
          if (wait) return { wait }
          const lease = now + 60000
          if (previous) db.prepare('UPDATE recovery_challenges SET resend_after=? WHERE token_hash=?').run(lease, hash)
          return { email, previous, lease }
        })
        if (delivery.expired) return fail(res, 410, 'Код больше не действует. Запросите новый.')
        if (delivery.wait) return mailThrottled(res, delivery.wait)
        const { email, previous, lease } = delivery
        let code, digest
        do {
          code = String(randomInt(1000000)).padStart(6, '0')
          digest = tokenHash(token + ':' + code + ':' + email)
        } while (digest === previous?.code_hash)
        try {
          await sendEmailVerificationCode(email, code)
        } catch (error) {
          logMailFailure('recovery_verification', error, correlationId)
          if (previous) db.prepare('UPDATE recovery_challenges SET resend_after=? WHERE token_hash=? AND resend_after=? AND code_hash=?')
            .run(previous.resend_after, hash, lease, previous.code_hash)
          return fail(res, 503, 'Не удалось отправить код. Попробуйте позже.')
        }
        const sentAt = Date.now()
        if (previous) {
          const result = db.prepare('UPDATE recovery_challenges SET code_hash=?,expires_at=?,resend_after=?,attempts=0 WHERE token_hash=? AND resend_after=? AND code_hash=?')
            .run(digest, sentAt + 600000, sentAt + 60000, hash, lease, previous.code_hash)
          if (!result.changes) return fail(res, 410, 'Код больше не действует. Запросите новый.')
        } else {
          db.prepare('INSERT INTO recovery_challenges VALUES (?,?,?,?,?,?,0)')
            .run(hash, eventId, email, digest, sentAt + 600000, sentAt + 60000)
        }
        return send(res, 200, { ok: true, requestId: token, retryAfter: 60 })
      }
      const { requestId, code } = input
      if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(requestId) || typeof code !== 'string' || !/^\d{6}$/.test(code))
        return fail(res, 400, 'Введите шесть цифр из письма.')
      const hash = tokenHash(requestId)
      const result = transaction(() => {
        if (consumeRateLimit('recovery-confirm-ip', ip, 20, 900000)) return 429
        const challenge = db.prepare('SELECT * FROM recovery_challenges WHERE token_hash=?').get(hash)
        if (!challenge || challenge.expires_at <= now) return 410
        if (challenge.attempts >= 5) return 429
        const digest = tokenHash(requestId + ':' + code + ':' + challenge.email)
        if (!timingSafeEqual(Buffer.from(digest), Buffer.from(challenge.code_hash))) {
          db.prepare('UPDATE recovery_challenges SET attempts=attempts+1 WHERE token_hash=?').run(hash)
          return 400
        }
        db.prepare('DELETE FROM recovery_challenges WHERE token_hash=?').run(hash)
        return db.prepare('SELECT value FROM reservations WHERE event_id=? ORDER BY id').all(challenge.event_id)
          .map(row => JSON.parse(row.value))
          .filter(record => record.emailVerified !== false && record.email?.trim().toLowerCase() === challenge.email && record.places?.length)
          .map(({ id, guest, places, seatOrdinals }) => ({ id, guest, places, ...(seatOrdinals ? { seatOrdinals } : {}) }))
      })
      if (result === 410) return fail(res, 410, 'Код больше не действует. Запросите новый.')
      if (result === 429) return fail(res, 429, 'Слишком много попыток. Запросите новый код позже.')
      if (result === 400) return fail(res, 400, 'Код не подошёл. Проверьте цифры из письма.')
      return send(res, 200, { ok: true, bookings: result })
    }
    if (path === '/api/tickets/email' && req.method === 'POST') {
      return fail(res, 410, 'Откройте раздел «Мои приглашения» на странице события и подтвердите почту.')
    }
    if (path === '/api/tickets/claim' && req.method === 'POST') {
      const ip = requestIp(req)
      if (limited('claim', ip, 10, 600000)) return fail(res, 429, 'Слишком много попыток. Повторите позже.')
      const { token } = await body(req, smallBodyLimit)
      if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return fail(res, 400, 'Ссылка на приглашение недействительна. Откройте ссылку из письма или запросите новое письмо.')
      const access = db.prepare('SELECT event_id,reservation_id,expires_at,seat_id FROM ticket_links WHERE token_hash=?').get(tokenHash(token))
      if (!access || access.expires_at < Date.now()) return fail(res, 404, 'Ссылка на приглашение устарела. Запросите письмо ещё раз.')
      const row = db.prepare('SELECT value FROM reservations WHERE id=? AND event_id=?').get(access.reservation_id, access.event_id)
      const event = ticketEvent(access.event_id)
      if (!row || !event) return fail(res, 404, 'Приглашение больше недоступно. Проверьте раздел «Мои приглашения».')
      const record = JSON.parse(row.value)
      if (access.seat_id !== null) {
        const index = record.places.findIndex(place => place.id === access.seat_id)
        if (index < 0) return fail(res, 404, 'Приглашение больше недоступно. Проверьте раздел «Мои приглашения».')
        return send(res, 200, { ticket: seatInvitation(record, index), event })
      }
      return send(res, 200, { ticket: { id: record.id, guest: record.guest, places: record.places }, event })
    }
    if (path === '/api/bookings/manage' && ['POST', 'DELETE'].includes(req.method)) {
      const ip = requestIp(req)
      if (limited('manage-booking', ip, 24, 600000)) return fail(res, 429, 'Слишком много попыток. Повторите позже.')
      const { token, seats } = (await body(req, smallBodyLimit)) || {}
      if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return fail(res, 400, 'Ссылка для управления приглашениями недействительна. Запросите письмо ещё раз.')
      const cancelling = req.method === 'DELETE'
      if (cancelling && (!Array.isArray(seats) || seats.length < 1 || seats.length > 4 || seats.some(id => typeof id !== 'string'))) return fail(res, 400, 'Выберите места для отмены.')
      const result = transaction(() => {
        const access = db.prepare('SELECT * FROM booking_links WHERE token_hash=? AND expires_at>?').get(tokenHash(token), Date.now())
        return access && manageBooking(access, cancelling ? seats : null)
      })
      if (!result) return fail(res, 404, 'Ссылка для управления приглашениями устарела или недействительна. Запросите письмо ещё раз.')
      return send(res, 200, result)
    }
    if (!authenticated(req)) return fail(res, 401, 'Войдите в кабинет организатора.')
    if (path === '/api/admin/venue' && req.method === 'GET') {
      const venue = readWorkspace().workspace.venues.find((item) => item.id === url.searchParams.get('venue'))
      return venue ? send(res, 200, { venue }) : fail(res, 404, 'Площадка не найдена.')
    }
    if (path === '/api/admin/entry-list' && req.method === 'GET') {
      const eventId = url.searchParams.get('event')
      if (!publishedEvent(eventId)) return fail(res, 404, 'Опубликованный концерт не найден.')
      const csv = serializeEntryListCsv(rowsByEvent('reservations', eventId))
      return res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Disposition': 'attachment; filename="entry-list.csv"', 'X-Content-Type-Options': 'nosniff',
      }).end(csv)
    }
    if (path === '/api/admin/state' && req.method === 'GET') return send(res, 200, adminState())
    if (path === '/api/admin/occupancy' && req.method === 'GET') return send(res, 200, { reservations: allByEvent('reservations'), blocks: allByEvent('blocks'), archivedEventTotals: archivedEventTotals() })
    if (path === '/api/admin/workspace' && req.method === 'PUT') {
      const data = await body(req, workspaceBodyLimit)
      const current = readWorkspace()
      if (current.revision === data.revision) await validateWorkspace(data.workspace, current.workspace)
      const result = transaction(() => {
        if (current.revision !== data.revision || db.prepare('SELECT revision FROM workspace WHERE id=1').get().revision !== current.revision) return null
        validatePublishedLayouts(data.workspace, current.workspace)
        const now = Date.now()
        const { changes, conflicts } = checkPublication(current.workspace, data.workspace, now)
        if (conflicts.length) {
          const visible = conflicts.slice(0, maxLayoutConflicts)
          const more = conflicts.length > visible.length
          const reasons = { booked: 'оформлено приглашение', held: 'место удерживается', blocked: 'место закрыто' }
          const places = visible.filter(place => place.sector).map(place =>
            `${place.sector}, ряд ${place.row}, место ${place.number} — ${reasons[place.reason]}.`)
          const error = [layoutConflictMessage, ...places, more ? 'Есть и другие затронутые места.' : ''].filter(Boolean).join(' ')
          return { code: 'HALL_LAYOUT_CONFLICT', error, conflicts: visible, more }
        }
        // Compatible changes may alter the full layout key; keep only matching, active checkouts valid.
        const updateCheckout = db.prepare(`UPDATE pending_invitations SET layout=? WHERE event_id=? AND layout=? AND issued=0
          AND EXISTS (SELECT 1 FROM seat_holds WHERE event_id=pending_invitations.event_id
            AND token=pending_invitations.hold_token AND expires_at>?)`)
        for (const { id, oldLayout, newLayout } of changes) updateCheckout.run(newLayout, id, oldLayout, now)
        db.prepare('UPDATE workspace SET revision=?, value=? WHERE id=1').run(current.revision + 1, JSON.stringify(data.workspace))
        return { revision: current.revision + 1, workspace: data.workspace }
      })
      if (!result) return send(res, 409, {
        code: 'WORKSPACE_REVISION_CONFLICT',
        error: 'Данные изменились в другой вкладке. Скопируйте несохранённые правки перед обновлением.',
      })
      return send(res, result.code ? 409 : 200, result)
    }
    if (path === '/api/admin/blocks' && req.method === 'POST') {
      const { eventId, layout, places, reason } = await body(req, bulkSeatBodyLimit)
      if (!Array.isArray(places) || !places.length || places.length > 1500) return fail(res, 400, 'Выберите места.')
      const result = transaction(() => {
        const published = publishedEvent(eventId)
        if (!published || layoutKey(published.venue) !== layout) return 'layout'
        const valid = seatMap(published.venue)
        const ids = places.map((place) => place.id)
        if (new Set(ids).size !== ids.length || ids.some((id) => !valid.has(id))) return 'layout'
        const taken = new Set(rowsByEvent('reservations', eventId).flatMap((row) => row.places.map((place) => place.id)))
        const blocked = new Set(rowsByEvent('blocks', eventId).map((row) => row.id))
        const held = new Set(heldSeats(eventId).map(row => row.id))
        if (ids.some((id) => taken.has(id) || blocked.has(id) || held.has(id))) return 'taken'
        const insert = db.prepare('INSERT INTO blocks (event_id,seat_id,value) VALUES (?,?,?)')
        for (const id of ids) insert.run(eventId, id, JSON.stringify({ ...valid.get(id), reason: String(reason || '').slice(0, 200) }))
        return 'saved'
      })
      return send(res, 200, { result })
    }
    if (path === '/api/admin/blocks' && req.method === 'DELETE') {
      const { eventId, ids } = await body(req, bulkSeatBodyLimit)
      if (!Array.isArray(ids)) return fail(res, 400, 'Некорректные места.')
      const remove = db.prepare('DELETE FROM blocks WHERE event_id=? AND seat_id=?')
      transaction(() => { for (const id of ids) remove.run(eventId, id) })
      return send(res, 200, { ok: true })
    }
    if (path === '/api/admin/bookings/email' && req.method === 'POST') {
      if (!mailEnabled) return fail(res, 503, 'Отправка писем недоступна. Для помощи свяжитесь с организатором.')
      const { eventId, reservationId } = await body(req, smallBodyLimit)
      const row = db.prepare('SELECT value FROM reservations WHERE event_id=? AND id=?').get(eventId, reservationId)
      const record = row && JSON.parse(row.value)
      const event = ticketEvent(eventId)
      const address = normalizeMailbox(record?.email)
      if (!record || !event || !address) return fail(res, 404, 'У этого оформления нет адреса почты или приглашения уже недоступны.')
      if (record.emailVerified === false) return fail(res, 409, 'Зритель ещё не подтвердил адрес электронной почты.')
      if (db.prepare('SELECT 1 FROM checkout_mail_jobs WHERE reservation_id=?').get(reservationId))
        return fail(res, 409, 'Письмо уже отправляется. Обновите список через несколько минут.')
      let entries = []
      try {
        entries = issueInvitations(event, record)
        await sendTicketMail(address, entries)
        setMailStatus(eventId, reservationId, 'sent')
        return send(res, 200, { ok: true })
      } catch (error) {
        revokeInvitations(entries)
        setMailStatus(eventId, reservationId, 'failed')
        logMailFailure('admin_invitation_delivery', error, correlationId)
        return fail(res, 503, 'Не удалось отправить письмо.')
      }
    }
    if (path === '/api/admin/bookings' && req.method === 'DELETE') {
      const { eventId, reservationId } = await body(req, smallBodyLimit)
      transaction(() => deleteReservation(eventId, reservationId))
      return send(res, 200, { ok: true })
    }
    if (path === '/api/admin/import' && req.method === 'POST') {
      const data = await body(req, workspaceBodyLimit)
      await validateWorkspace(data.workspace)
      const dictionary = value => Boolean(value && typeof value === 'object' && !Array.isArray(value))
      if (!dictionary(data.bookings) || !dictionary(data.blocks)) return fail(res, 400, 'Некорректный файл JSON.')
      const preview = url.searchParams.get('preview') === '1'
      const fileDigest = createHash('sha256').update(JSON.stringify([data.format, data.exportedAt, data.workspace, data.bookings, data.blocks])).digest('hex')
      if (!authenticated(req)) return fail(res, 401, 'Войдите в кабинет организатора.')
      const session = adminAuth.authenticated(req) ? adminAuth.token(req) : sessionToken(req)
      const outcome = transaction(() => {
        const now = Date.now()
        if (db.prepare('SELECT 1 FROM reservations LIMIT 1').get() ||
            db.prepare('SELECT 1 FROM seat_holds WHERE expires_at>? LIMIT 1').get(now)) return importConflict
        validatePublishedLayouts(data.workspace)
        const imported = validateBackupPlaces(data.workspace, data.bookings, data.blocks)
        const current = readWorkspace()
        const stateDigest = importStateFingerprint(current.revision)
        if (preview) {
          const expires = now + importPreviewTtl
          const token = expires + '.' + importPreviewMac(session, expires, fileDigest, stateDigest)
          return {
            token,
            before: {
              events: current.workspace.events.length, venues: current.workspace.venues.length,
              bookings: 0, seats: 0, blocks: db.prepare('SELECT count(*) AS count FROM blocks').get().count,
            },
            after: { events: data.workspace.events.length, venues: data.workspace.venues.length, ...imported },
          }
        }
        if (!matchesImportPreview(data.previewToken, session, fileDigest, stateDigest, now)) return importPreviewRequired
        db.prepare('DELETE FROM checkout_mail_jobs').run()
        db.prepare('DELETE FROM cancellation_mail_jobs').run()
        db.prepare('DELETE FROM reservations').run()
        db.prepare('DELETE FROM blocks').run()
        db.prepare('DELETE FROM ticket_links').run()
        db.prepare('DELETE FROM booking_links').run()
        db.prepare('DELETE FROM seat_holds').run()
        db.prepare('DELETE FROM pending_invitations').run()
        db.prepare('DELETE FROM recovery_challenges').run()
        db.prepare("DELETE FROM personal_data_consents WHERE purpose='viewer'").run()
        const bookingInsert = db.prepare('INSERT INTO reservations (id,event_id,value) VALUES (?,?,?)')
        const blockInsert = db.prepare('INSERT INTO blocks (event_id,seat_id,value) VALUES (?,?,?)')
        for (const [eventId, records] of Object.entries(data.bookings)) for (const record of records) bookingInsert.run(record.id, eventId, JSON.stringify(record))
        for (const [eventId, records] of Object.entries(data.blocks)) for (const record of records) blockInsert.run(eventId, record.id, JSON.stringify(record))
        const revision = current.revision + 1
        db.prepare('UPDATE workspace SET revision=?, value=? WHERE id=1').run(revision, JSON.stringify(data.workspace))
        return null
      })
      if (outcome?.code) return send(res, 409, outcome)
      return send(res, 200, outcome || adminState())
    }
    return fail(res, 404, 'Не найдено.')
  } catch (error) {
    if (error instanceof AccountError && !res.headersSent && !res.destroyed)
      return send(res, error.status, { error: error.message, state: error.state })
    if (error instanceof PublicHttpError && !res.headersSent && !res.destroyed) {
      if (error.status === 413) res.setHeader('Connection', 'close')
      return fail(res, error.status, error.message)
    }
    if (((path === '/api/admin/workspace' && req.method === 'PUT') || path === '/api/admin/import') &&
        error?.code === 'ERR_SQLITE_ERROR' && [5, 6].includes(error.errcode & 255) && !res.headersSent && !res.destroyed) {
      return fail(res, 503, 'База данных занята. Попробуйте ещё раз.')
    }
    logRequestFailure(error, correlationId)
    if (res.headersSent || res.destroyed) return res.destroy()
    return fail(res, 500, 'Сервис временно недоступен. Попробуйте позже.')
  }
}).listen(port, '0.0.0.0', logStarted)

const sessionSweep = setInterval(() => {
  pruneSessions(Date.now())
  try {
    organizerAccounts.prune()
    const now = Date.now()
    transaction(() => {
      for (const table of ['ticket_links','booking_links','invitation_email_checks','recovery_challenges','seat_holds'])
        db.prepare('DELETE FROM '+table+' WHERE expires_at<=?').run(now)
      db.prepare('DELETE FROM rate_limits WHERE at<?').run(now-1800000)
    })
  } catch (error) { logRequestFailure(error, randomUUID()) }
}, 60_000)
sessionSweep.unref()
if (process.env.PERSONAL_DATA_RETENTION === 'apply') {
  const sweep = () => {
    try { runRetention(db, { timeZone: eventTimeZone, apply: true }) }
    catch (error) { logRequestFailure(error, randomUUID()) }
  }
  const retentionTimer = setInterval(sweep, 60 * 60_000)
  retentionTimer.unref()
  server.once('close', () => clearInterval(retentionTimer))
  sweep()
}
server.once('close', () => clearInterval(sessionSweep))
if (proxyAddress.enabled) {
  const refresh = () => { void proxyAddress.refresh() }
  refresh()
  const proxySweep = setInterval(refresh, 5000)
  proxySweep.unref()
  server.once('close', () => clearInterval(proxySweep))
}


if (mailEnabled) {
  for (const processQueue of [processCheckoutMailQueue, processCancellationMailQueue]) {
    let processing = false
    const timer = setInterval(async () => {
      if (processing) return
      processing = true
      try { await processQueue() }
      catch (error) { logRequestFailure(error, randomUUID()) }
      finally { processing = false }
    }, 1000)
    timer.unref()
    server.once('close', () => clearInterval(timer))
  }
}
