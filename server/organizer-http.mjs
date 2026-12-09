import { normalizeMailbox } from './mailbox.mjs'
import { AccountError } from './organizer-accounts.mjs'

const halfHour = 30 * 60_000
const badLogin = 'Электронная почта или пароль не подошли.'
export function organizerHttp({ accounts, mode, body, send, fail, requestIp, limited, previousLegacyToken, retireLegacy, sendLink, reportMailError, secure, legacyCookie }) {
  const personalToken = req => /(?:^|;\s*)kruzheva_organizer=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie || '')?.[1]
  const personalCookie = (token, age) => `kruzheva_organizer=${token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${age}${secure ? '; Secure' : ''}`
  const expired = () => ({ 'Set-Cookie': personalCookie('', 0) })
  let sending = 0
  async function deliver(message, correlationId) {
    if (!message) return true
    try { await sendLink(message); return true }
    catch (error) {
      accounts.sendFailed(message.digest)
      reportMailError('organizer_link', error, correlationId)
      return false
    }
  }
  const limits = (key, pairs) => {
    const outcomes = pairs.map(([suffix, value, max]) => limited(`organizer-${key}-${suffix}`, value, max, halfHour))
    if (outcomes.includes(true)) throw new AccountError(429, 'Слишком много попыток. Попробуйте позже.')
  }
  const json = req => {
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))
      throw new AccountError(415, 'Ожидается запрос JSON.')
    return body(req, 8192)
  }
  async function handle(path, req, res, correlationId) {
    const method = req.method
    const token = personalToken(req)
    if (path === '/api/organizer/mode' && method === 'GET') return send(res, 200, { mode })
    if (path === '/api/logout' && method === 'POST') {
      accounts.logout(token)
      retireLegacy(previousLegacyToken(req))
      return send(res, 200, { ok: true }, { 'Set-Cookie': [personalCookie('', 0), legacyCookie('', 0)] })
    }
    if (path === '/api/login' && method === 'POST' && mode !== 'legacy') {
      const ip = requestIp(req)
      const data = await json(req)
      const email = normalizeMailbox(data.email)
      // During migration only, no email deliberately selects the old password path.
      if (mode === 'migrate' && (data.email === undefined || data.email === '')) return { legacy: data }
      limits('login', [['ip', ip, 16], ['address', email || '-', 10], ['global', 'all', 160]])
      const result = await accounts.login(email, data.password, token)
      if (!result) return fail(res, 401, badLogin)
      retireLegacy(previousLegacyToken(req))
      return send(res, 200, { ok: true }, {
        'Set-Cookie': [personalCookie(result, 43200), legacyCookie('', 0)],
      })
    }
    if (!path.startsWith('/api/organizer/')) return false
    if (mode === 'legacy') return fail(res, 404, 'Личные учётные записи пока отключены.')
    if (path === '/api/organizer/recovery' && method === 'POST') {
      const { email: input } = await json(req)
      const email = normalizeMailbox(input)
      const ip = requestIp(req)
      // Per-IP/address and global budgets are identical for known and unknown addresses.
      const throttled = [['ip', ip, 8], ['address', email || '-', 3], ['global', 'all', 40]]
        .map(([field, value, max]) => limited(`organizer-reset-${field}`, value, max, halfHour)).includes(true)
      if (!throttled && email && sending < 4) {
        sending++
        setImmediate(async () => {
          try { await deliver(accounts.requestReset(email), correlationId) }
          catch (error) { reportMailError('organizer_link', error, correlationId) }
          finally { sending-- }
        })
      }
      return send(res, 200, { ok: true })
    }
    if (['/api/organizer/link', '/api/organizer/finish'].includes(path) && method === 'POST') {
      const data = await json(req)
      limits(path.endsWith('/finish') ? 'finish' : 'link', [['ip', requestIp(req), 24]])
      if (path.endsWith('/link')) return send(res, 200, accounts.linkDetails(data.token, token))
      const result = await accounts.finishLink(data.token, token, data.password, data.confirmation, data.consent, data.consentVersion)
      return send(res, 200, result, result.purpose === 'email' ? expired() : {})
    }
    const current = accounts.session(token)
    if (!current) return fail(res, 401, 'Войдите в кабинет организатора.')
    if (path === '/api/organizer/account' && method === 'GET') return send(res, 200, { email: current.email })
    if (path === '/api/organizer/account/sessions' && method === 'POST') {
      await json(req)
      accounts.logoutAll(token)
      return send(res, 200, { ok: true }, expired())
    }
    if (path === '/api/organizer/account/password' && method === 'POST') {
      const { currentPassword, password, confirmation } = await json(req)
      limits('change-password', [['account', current.id, 8]])
      await accounts.changePassword(token, currentPassword, password, confirmation)
      return send(res, 200, { ok: true }, expired())
    }
    if (path === '/api/organizer/account/email' && method === 'POST') {
      const { currentPassword, email } = await json(req)
      limits('change-email', [['account', current.id, 5]])
      const message = await accounts.changeEmail(token, currentPassword, normalizeMailbox(email))
      if (!await deliver(message, correlationId)) return fail(res, 503, 'Не удалось отправить письмо. Повторите попытку позже.')
      return send(res, 200, { ok: true })
    }
    return fail(res, 404, 'Не найдено.')
  }
  return { handle: async (...args) => {
    const result = await handle(...args)
    return result === false || result?.legacy ? result : true
  }, token: personalToken, clear: req => { accounts.logout(personalToken(req)); return personalCookie('', 0) }, authenticated: req => mode !== 'legacy' && !!accounts.session(personalToken(req)) }
}
