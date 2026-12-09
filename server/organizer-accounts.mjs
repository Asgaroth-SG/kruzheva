import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { normalizeMailbox } from './mailbox.mjs'
import { createConsentStore } from './personal-data-consents.mjs'

const derive = promisify(scrypt)
const opts = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }
const hour = 3600_000
const validToken = /^[A-Za-z0-9_-]{43}$/
const hash = value => createHash('sha256').update(value).digest('hex')
const secret = () => randomBytes(32).toString('base64url')
const dummySalt = randomBytes(32)
const dummyHash = randomBytes(32)
let hashing = false

async function derivePassword(password, salt) {
  // 128 MiB per derivation; bound concurrent work before allocating memory.
  if (hashing) throw new AccountError(503, 'Сервис занят. Повторите попытку через несколько секунд.')
  hashing = true
  try { return await derive(password, salt, 32, opts) }
  finally { hashing = false }
}
export const acceptablePassword = password => typeof password === 'string' &&
  [...password].length >= 12 && Buffer.byteLength(password) <= 1024 && !/[\u0000-\u001f\u007f]/u.test(password)
const loginPassword = password => typeof password === 'string' && Buffer.byteLength(password) <= 1024
export class AccountError extends Error {
  constructor(status, text, state) { super(text); this.status = status; this.state = state }
}
const conflict = () => new AccountError(409, 'Настройки учётной записи изменились. Войдите заново и повторите действие.')
export function organizerOrigin(value) {
  let url
  try { url = new URL(value) } catch { throw new AccountError(500, 'Настройте SITE_ORIGIN.') }
  if (url.origin !== value || !(url.protocol === 'https:' ||
    url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    throw new AccountError(500, 'SITE_ORIGIN должен быть точным HTTPS-адресом сайта.')
  return value
}
export function createOrganizerStore(db, { origin, now = Date.now, consents = createConsentStore(db, { now }) } = {}) {
  origin = organizerOrigin(origin)
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizer_accounts (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN ('pending','active','revoked')),
      password_salt BLOB, password_hash BLOB, version INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS organizer_tokens (
      digest TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES organizer_accounts(id),
      purpose TEXT NOT NULL CHECK (purpose IN ('invite','reset','email')),
      new_email TEXT, version INTEGER NOT NULL, expires INTEGER NOT NULL,
      used INTEGER, invalidated INTEGER
    );
    CREATE INDEX IF NOT EXISTS organizer_tokens_account ON organizer_tokens(account_id,purpose);
    CREATE INDEX IF NOT EXISTS organizer_tokens_expiry ON organizer_tokens(expires);
    CREATE TABLE IF NOT EXISTS organizer_sessions (
      digest TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES organizer_accounts(id),
      version INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS organizer_sessions_account ON organizer_sessions(account_id);
    CREATE INDEX IF NOT EXISTS organizer_sessions_expiry ON organizer_sessions(expires);
  `)
  if (!db.prepare('PRAGMA table_info(organizer_accounts)').all().some(column => column.name === 'revoked_at')) {
    db.exec('ALTER TABLE organizer_accounts ADD COLUMN revoked_at INTEGER')
  }
  const tx = fn => {
    db.exec('BEGIN IMMEDIATE')
    try { const result = fn(); db.exec('COMMIT'); return result }
    catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const byEmail = email => db.prepare('SELECT * FROM organizer_accounts WHERE email=?').get(email)
  const byId = id => db.prepare('SELECT * FROM organizer_accounts WHERE id=?').get(id)
  const clearSessions = id => db.prepare('DELETE FROM organizer_sessions WHERE account_id=?').run(id)
  const invalidate = id => db.prepare('UPDATE organizer_tokens SET invalidated=? WHERE account_id=? AND used IS NULL AND invalidated IS NULL').run(now(), id)
  const prune = () => {
    db.prepare('DELETE FROM organizer_tokens WHERE expires<?').run(now() - 48 * hour)
    db.prepare('DELETE FROM organizer_sessions WHERE expires<=?').run(now())
  }
  const session = token => {
    if (typeof token !== 'string' || !validToken.test(token)) return null
    return db.prepare(`SELECT a.* FROM organizer_sessions s JOIN organizer_accounts a ON a.id=s.account_id
      WHERE s.digest=? AND s.expires>? AND a.status='active' AND a.version=s.version`).get(hash(token), now()) || null
  }
  const logout = token => {
    if (typeof token === 'string' && validToken.test(token))
      db.prepare('DELETE FROM organizer_sessions WHERE digest=?').run(hash(token))
  }
  const issueLink = (account, purpose, newEmail = null) => {
    prune()
    db.prepare('UPDATE organizer_tokens SET invalidated=? WHERE account_id=? AND purpose=? AND used IS NULL AND invalidated IS NULL')
      .run(now(), account.id, purpose)
    const token = secret()
    db.prepare(`INSERT INTO organizer_tokens(digest,account_id,purpose,new_email,version,expires) VALUES (?,?,?,?,?,?)`)
      .run(hash(token), account.id, purpose, newEmail, account.version, now() + (purpose === 'invite' ? 24 * hour : hour / 2))
    const link = new URL('/admin/setup', origin)
    link.hash = token // Never carried in the request URI or Referer.
    return { email: newEmail || account.email, purpose, link: link.href, digest: hash(token) }
  }
  const readLink = (token, currentToken) => {
    const row = typeof token === 'string' && validToken.test(token)
      ? db.prepare('SELECT * FROM organizer_tokens WHERE digest=?').get(hash(token)) : null
    const invalid = () => new AccountError(404, 'Ссылка недействительна. Запросите новую.', 'invalid')
    if (!row) throw invalid()
    if (row.used !== null) throw new AccountError(410, 'Эта ссылка уже использована.', 'used')
    if (row.invalidated !== null) throw invalid()
    if (row.expires <= now()) throw new AccountError(410, 'Срок действия ссылки истёк. Запросите новую.', 'expired')
    const account = byId(row.account_id)
    if (!account || account.version !== row.version || account.status !== (row.purpose === 'invite' ? 'pending' : 'active')) throw invalid()
    if (row.purpose === 'email' && session(currentToken)?.id !== account.id)
      throw new AccountError(401, 'Сначала войдите в кабинет со старым адресом, затем снова откройте ссылку из письма.', 'signin')
    return { row, account }
  }
  const requireCurrent = token => {
    const account = session(token)
    if (!account) throw new AccountError(401, 'Войдите в кабинет организатора.')
    return account
  }
  const checkCurrent = async (token, currentPassword) => {
    const account = requireCurrent(token)
    if (!loginPassword(currentPassword)) throw new AccountError(401, 'Текущий пароль не подошёл.')
    const result = await derivePassword(currentPassword, account.password_salt)
    if (!timingSafeEqual(result, account.password_hash)) throw new AccountError(401, 'Текущий пароль не подошёл.')
    return account
  }
  return {
    session, logout, prune,
    list: () => db.prepare('SELECT email,status,created_at FROM organizer_accounts ORDER BY email').all(),
    sendFailed: digest => db.prepare('UPDATE organizer_tokens SET invalidated=? WHERE digest=? AND used IS NULL').run(now(), digest),
    adminLink(command, emailInput) {
      const email = normalizeMailbox(emailInput)
      if (!email) throw new AccountError(400, 'Укажите один корректный адрес электронной почты.')
      return tx(() => {
        let account = byEmail(email)
        if (command === 'invite') {
          if (account) throw new AccountError(409, 'Учётная запись уже существует. Используйте resend, reset или list.')
          db.prepare("INSERT INTO organizer_accounts(id,email,status,created_at) VALUES (?,?,'pending',?)").run(randomUUID(), email, now())
          account = byEmail(email)
        }
        if (!account) throw new AccountError(404, 'Учётная запись не найдена.')
        if (command === 'revoke') {
          db.prepare("UPDATE organizer_accounts SET status='revoked',revoked_at=COALESCE(revoked_at,?),version=version+1,password_salt=NULL,password_hash=NULL WHERE id=?").run(now(),account.id)
          clearSessions(account.id); invalidate(account.id)
          return null
        }
        if (command === 'restore') {
          if (account.status !== 'revoked')
            throw new AccountError(409, 'Аккаунт не заблокирован.')
          clearSessions(account.id)
          invalidate(account.id)
          db.prepare("UPDATE organizer_accounts SET status='pending',revoked_at=NULL,version=version+1,password_salt=NULL,password_hash=NULL WHERE id=?").run(account.id)
          account = byId(account.id)
        }
        const purpose = command === 'reset' ? 'reset' : 'invite'
        if (account.status !== (purpose === 'reset' ? 'active' : 'pending'))
          throw new AccountError(409, 'Текущий статус учётной записи не допускает эту операцию.')
        return issueLink(account, purpose)
      })
    },
    requestReset(email) {
      return tx(() => {
        const account = byEmail(email)
        if (account?.status !== 'active') return null
        const existing = db.prepare(`
          SELECT 1 FROM organizer_tokens
          WHERE account_id=? AND purpose='reset'
          AND version=? AND expires>?
          AND used IS NULL AND invalidated IS NULL
          LIMIT 1
        `).get(account.id, account.version, now())
        if (existing) return null
        return issueLink(account, 'reset')
      })
    },
    linkDetails(token, currentToken) {
      const { row, account } = readLink(token, currentToken)
      return { purpose: row.purpose, email: row.new_email || account.email }
    },
    async finishLink(token, currentToken, password, confirmation, accepted, version) {
      const { row: before } = readLink(token, currentToken)
      if (before.purpose === 'invite' && !consents.accepts('organizer', accepted, version))
        throw new AccountError(400, 'Подтвердите согласие на обработку персональных данных. При необходимости обновите страницу.')
      let salt, digest
      if (before.purpose !== 'email') {
        if (!acceptablePassword(password) || password !== confirmation)
          throw new AccountError(400, 'Пароли должны совпадать и содержать не менее 12 символов (до 1024 байт).')
        salt = randomBytes(32)
        digest = await derivePassword(password, salt)
      }
      return tx(() => {
        const { row, account } = readLink(token, currentToken)
        if (row.purpose === 'email') {
          if (byEmail(row.new_email)) throw new AccountError(409, 'Не удалось изменить адрес. Запросите новую ссылку.')
          db.prepare('UPDATE organizer_accounts SET email=?,version=version+1 WHERE id=?').run(row.new_email, account.id)
        } else {
          db.prepare("UPDATE organizer_accounts SET status='active',password_salt=?,password_hash=?,version=version+1 WHERE id=?")
            .run(salt, digest, account.id)
        }
        if (row.purpose === 'invite') consents.record('organizer', account.id)
        db.prepare('UPDATE organizer_tokens SET used=? WHERE digest=?').run(now(), row.digest)
        clearSessions(account.id); invalidate(account.id)
        return { purpose: row.purpose }
      })
    },
    async login(email, password, previous) {
      const account = byEmail(email)
      if (!loginPassword(password)) return null
      const active = account?.status === 'active'
      const digest = await derivePassword(password, active ? account.password_salt : dummySalt)
      if (!timingSafeEqual(digest, active ? account.password_hash : dummyHash) || !active) return null
      return tx(() => {
        const fresh = byId(account.id)
        if (fresh?.status !== 'active' || fresh.version !== account.version) return null
        prune(); logout(previous)
        const token = secret()
        db.prepare('INSERT INTO organizer_sessions(digest,account_id,version,expires) VALUES (?,?,?,?)')
          .run(hash(token), fresh.id, fresh.version, now() + 12 * hour)
        return token
      })
    },
    async changePassword(token, currentPassword, password, confirmation) {
      if (!acceptablePassword(password) || password !== confirmation)
        throw new AccountError(400, 'Пароли должны совпадать и содержать не менее 12 символов (до 1024 байт).')
      const account = await checkCurrent(token, currentPassword)
      const salt = randomBytes(32)
      const digest = await derivePassword(password, salt)
      tx(() => {
        if (session(token)?.version !== account.version) throw conflict()
        db.prepare('UPDATE organizer_accounts SET password_salt=?,password_hash=?,version=version+1 WHERE id=?')
          .run(salt, digest, account.id)
        clearSessions(account.id); invalidate(account.id)
      })
    },
    async changeEmail(token, currentPassword, email) {
      if (!email) throw new AccountError(400, 'Проверьте новый адрес электронной почты.')
      const account = await checkCurrent(token, currentPassword)
      return tx(() => {
        if (session(token)?.version !== account.version) throw conflict()
        if (byEmail(email)) throw new AccountError(409, 'Этот адрес нельзя использовать.')
        return issueLink(account, 'email', email)
      })
    },
    logoutAll(token) {
      return tx(() => {
        const account = requireCurrent(token)
        clearSessions(account.id)
      })
    },
  }
}
