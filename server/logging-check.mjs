import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { closeSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

const secrets = {
  email: 'mail03-secret@example.test',
  phone: '+70000003127',
  name: 'Синтетическое Имя MAIL03',
  adminPassword: 'MAIL03-admin-password-fixture',
  smtpPassword: 'MAIL03-smtp-password-fixture',
  code: '219834',
  recovery: 'MAIL03-recovery-token-fixture',
  cancellation: 'MAIL03-cancellation-token-fixture',
  session: 'MAIL03-session-fixture',
  authorization: 'MAIL03-authorization-fixture',
  cookie: 'MAIL03-cookie-fixture',
  letter: 'MAIL03-letter-fixture',
  support: 'MAIL03-support-fixture',
  url: 'MAIL03-url-query-fixture',
  nested: 'MAIL03-nested-fixture',
  response: 'MAIL03-response-fixture',
  message: 'MAIL03-message-fixture',
  stack: 'MAIL03-stack-fixture',
  serialized: 'MAIL03-serialized-fixture',
  unexpected: 'MAIL03-unexpected-fixture',
  ip: '192.0.2.231',
}
const diagnostics = [
  [{ code: 'EAUTH', responseCode: 535 }, 'smtp_authentication', 'error', 535, 'EAUTH'],
  [{ responseCode: 451 }, 'smtp_temporary_failure', 'warn', 451],
  [{ responseCode: 554 }, 'smtp_permanent_failure', 'error', 554],
  [{ code: 'EDNS' }, 'smtp_dns', 'error', undefined, 'EDNS'],
  [{ code: 'ECONNREFUSED' }, 'smtp_connection', 'error', undefined, 'ECONNREFUSED'],
  [{ code: 'ETIMEDOUT' }, 'smtp_timeout', 'error', undefined, 'ETIMEDOUT'],
  [{ code: 'ESOCKET', command: 'STARTTLS' }, 'smtp_tls', 'error', undefined, 'ESOCKET'],
  [{ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550 }, 'smtp_recipient', 'error', 550, 'EENVELOPE'],
  [{ code: 'APP_MAIL_COMPOSITION' }, 'mail_composition', 'error', undefined, 'APP_MAIL_COMPOSITION'],
  [{}, 'unknown_error', 'error'],
  [null, 'unknown_error', 'error'],
  [{ code: secrets.unexpected, responseCode: '499' }, 'unknown_error', 'error'],
]

async function capture(args, env = process.env) {
  const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 })
  const output = { stdout: '', stderr: '' }
  for (const stream of ['stdout', 'stderr']) {
    child[stream].setEncoding('utf8')
    child[stream].on('data', chunk => { output[stream] += chunk })
  }
  const [code] = await once(child, 'close')
  return { ...output, code }
}

function checkLines(output) {
  const withoutRequestIds = output.replaceAll(/"requestId":"[a-f0-9-]{36}"/g, '')
  for (const value of Object.values(secrets)) {
    assert.ok(!withoutRequestIds.includes(value), 'Sensitive fixture appeared in final output')
  }
  const lines = output.trim().split('\n')
  for (const line of lines) {
    assert.ok(Buffer.byteLength(line) <= 1024)
    assert.doesNotMatch(line, /[\u0000-\u001f]/)
  }
  return lines.map(line => JSON.parse(line))
}

if (process.argv[2] !== 'fixture') {
  const result = await capture([fileURLToPath(import.meta.url), 'fixture'])
  assert.equal(result.code, 0, 'Logging test subprocess failed')
  const started = checkLines(result.stdout)
  assert.equal(started.length, 1)
  assert.equal(started[0].event, 'app.started')
  const logs = checkLines(result.stderr)
  const recovery = logs.filter(record => record.operation === 'recovery_verification')
  assert.deepEqual(recovery.map(({ category, level, smtpStatus, code }) => [category, level, smtpStatus, code]),
    diagnostics.map(([, ...expected]) => [expected[0], expected[1], expected[2], expected[3]]))
  assert.equal(logs.length, diagnostics.length + 4)
  assert.equal(logs.filter(record => record.operation === 'support_message').length, 1)
  assert.equal(logs.filter(record => record.operation === 'support_confirmation').length, 1)
  const http = logs.filter(record => record.event === 'http.request.failed')
  assert.deepEqual(http.map(({ status, category }) => [status, category]), [
    [500, 'internal_error'], [500, 'database_error'],
  ])
  for (const record of logs) {
    assert.ok(Object.keys(record).every(key => ['time', 'level', 'event', 'operation', 'category', 'status', 'code', 'smtpStatus', 'requestId'].includes(key)))
    assert.equal(new Date(record.time).toISOString(), record.time)
    assert.match(record.requestId, /^[\da-f-]{36}$/)
  }
  assert.equal(new Set(logs.map(record => record.requestId)).size, logs.length)
  const entrypoint = fileURLToPath(new URL('./start.mjs', import.meta.url))
  const fatal = await capture([entrypoint], {
    ...process.env, DB_PATH: ':memory:', SITE_ORIGIN: 'http://localhost:39881', ADMIN_PASSWORD: secrets.adminPassword,
    SMTP_ENABLED: 'true', SMTP_HOST: '', SMTP_PASSWORD: secrets.smtpPassword,
  })
  assert.equal(fatal.code, 1)
  assert.equal(fatal.stdout, '')
  assert.deepEqual(checkLines(fatal.stderr).map(({ event, category }) => [event, category]), [['app.fatal', 'configuration_error']])
  const forceFatal = 'data:text/javascript,' + encodeURIComponent(
    `setTimeout(() => { throw new Error(${JSON.stringify(secrets.message)}) }, 500)`,
  )
  const crashed = await capture(['--import', forceFatal, entrypoint], {
    ...process.env, PORT: process.env.LOGGING_TEST_PORT || '39881', DB_PATH: ':memory:',
    SITE_ORIGIN: 'http://localhost:39881', ADMIN_PASSWORD: secrets.adminPassword, SMTP_ENABLED: 'false',
  })
  assert.equal(crashed.code, 1)
  assert.deepEqual(checkLines(crashed.stderr).map(({ event, category }) => [event, category]), [['app.fatal', 'internal_error']])
  console.log('Logging privacy checks passed')
} else {
  const port = process.env.LOGGING_TEST_PORT || '39881'
  const origin = 'http://127.0.0.1:' + port
  Object.assign(process.env, {
    PORT: port, SITE_ORIGIN: origin, DB_PATH: ':memory:',
    ADMIN_PASSWORD: secrets.adminPassword, SMTP_PASSWORD: secrets.smtpPassword,
  })
  const mail = globalThis.loggingTestMail = { fail: false, error: null }
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier !== './mailer.mjs') return next(specifier, context)
      const source = `
        const mail = globalThis.loggingTestMail
        function deliver() { if (mail.fail) throw mail.error }
        export const mailEnabled = true
        export async function sendEmailVerificationCode() { deliver() }
        export async function sendTicketMail() { deliver() }
        export async function sendCancellationMail() { deliver() }
        export async function sendSupportMail() { if (!mail.confirmationOnly) deliver() }
        export async function sendSupportConfirmation() { deliver() }
      `
      return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true }
    },
  })
  const { server, database } = await import('./index.mjs')
  if (!server.listening) await once(server, 'listening')
  const venue = { id: 'venue', name: 'Synthetic hall', sections: [{ key: 'P', name: 'Партер', rows: 1, width: 2 }] }
  const workspace = JSON.stringify({ events: [{ id: 'concert', published: { id: 'concert', venue } }], venues: [venue] })
  const saveWorkspace = database.prepare('UPDATE workspace SET value=?')
  saveWorkspace.run(workspace)
  const booking = JSON.stringify({ id: 'fixture', guest: secrets.name, email: secrets.email, phone: secrets.phone, places: [{ id: 'P-1-2' }] })
  database.prepare('INSERT INTO reservations VALUES (?, ?, ?)').run('fixture', 'concert', booking)
  const headers = {
    Origin: origin,
    'Content-Type': 'application/json',
    Cookie: 'kruzheva_session=' + secrets.session + '; fixture=' + secrets.cookie,
    Authorization: 'Bearer ' + secrets.authorization,
    'X-Forwarded-For': secrets.ip,
  }
  async function send(path, payload, ip = secrets.ip) {
    const response = await fetch(origin + path + '?token=' + secrets.url, {
      method: 'POST', headers: { ...headers, 'X-Forwarded-For': ip }, body: JSON.stringify(payload),
    })
    return { status: response.status, body: await response.json() }
  }
  const recover = (email, ip) => send('/api/tickets/recovery', { eventId: 'concert', email }, ip)
  const supportPayload = { consent: true, name: secrets.name, email: secrets.email, message: secrets.support, page: '/?token=' + secrets.url }
  try {
    for (const address of [secrets.email, 'empty-mail03@example.test']) {
      const result = await recover(address)
      assert.equal(result.status, 200)
      assert.match(result.body.requestId, /^[A-Za-z0-9_-]{43}$/)
      assert.deepEqual({ ...result.body, requestId: 'opaque' }, { ok: true, requestId: 'opaque', retryAfter: 60 })
    }
    const errorWithSecrets = details => Object.assign(new Error(secrets.message + '\r\nfalse-log\n' + 'x'.repeat(10000), {
      cause: { values: [secrets.nested, secrets.code, secrets.recovery, secrets.cancellation] },
    }), {
      stack: secrets.stack, response: secrets.response + ' ' + secrets.email,
      envelope: { to: [secrets.email], message: secrets.letter },
      serialized: JSON.stringify({ marker: secrets.serialized }), unexpected: secrets.unexpected,
      secretConfig: { password: secrets.smtpPassword },
      ...details,
    })
    mail.fail = true
    for (const [index, [details]] of diagnostics.entries()) {
      mail.error = details ? errorWithSecrets(details) : secrets.message
      const result = await recover('failure-' + index + '@example.test', '192.0.2.' + (10 + index))
      assert.deepEqual(result, { status: 503, body: { error: 'Не удалось отправить код. Попробуйте позже.' } })
    }
    mail.error = errorWithSecrets({ code: 'EAUTH', responseCode: 535 })
    assert.deepEqual(await send('/api/support', supportPayload), {
      status: 503, body: { error: 'Не удалось отправить сообщение. Попробуйте позже.' },
    })
    mail.confirmationOnly = true
    const support = await send('/api/support', supportPayload)
    assert.equal(support.status, 200)
    assert.equal(support.body.confirmationSent, false)
    const malformed = await fetch(origin + '/api/login?token=' + secrets.url, { method: 'POST', headers, body: '{' + secrets.adminPassword })
    assert.equal(malformed.status, 400)
    assert.deepEqual(await malformed.json(), { error: 'Некорректный JSON.' })
    saveWorkspace.run(secrets.serialized)
    const failed = await fetch(origin + '/api/public?token=' + secrets.url, { headers })
    assert.equal(failed.status, 500)
    assert.deepEqual(await failed.json(), { error: 'Сервис временно недоступен. Попробуйте позже.' })
    saveWorkspace.run(workspace)
    const login = await fetch(origin + '/api/login', {
      method: 'POST', headers, body: JSON.stringify({ password: secrets.adminPassword }),
    })
    assert.equal(login.status, 200)
    const cookie = login.headers.get('set-cookie').split(';')[0]
    database.exec("CREATE TRIGGER reject_update BEFORE UPDATE ON workspace BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END")
    const updated = await fetch(origin + '/api/admin/workspace', {
      method: 'PUT', headers: { ...headers, Cookie: cookie },
      body: JSON.stringify({
        workspace: { events: [{ id: 'concert', title: 'Synthetic concert', published: { id: 'concert', venue } }], venues: [venue] },
        revision: 0,
      }),
    })
    assert.equal(updated.status, 500)
    assert.deepEqual(await updated.json(), { error: 'Сервис временно недоступен. Попробуйте позже.' })
    assert.equal(database.prepare('SELECT value FROM workspace WHERE id=1').get().value, workspace)
    assert.equal(database.prepare('SELECT value FROM reservations WHERE id=?').get('fixture').value, booking)
    closeSync(2)
    assert.equal((await send('/api/support', supportPayload)).status, 200)
    assert.equal((await fetch(origin + '/api/health')).status, 200)
  } finally {
    server.close()
  }
}
