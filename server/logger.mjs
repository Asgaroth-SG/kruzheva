import { writeSync } from 'node:fs'

const operations = new Set([
  'checkout_verification', 'invitation_verification', 'recovery_verification',
  'invitation_delivery', 'verified_invitation_delivery', 'admin_invitation_delivery',
  'cancellation_link', 'support_message', 'support_confirmation',
])

const mailCodes = new Map([
  ['ECONNECTION', 'smtp_connection'], ['ECONNREFUSED', 'smtp_connection'],
  ['ECONNRESET', 'smtp_connection'], ['EHOSTUNREACH', 'smtp_connection'],
  ['ENETUNREACH', 'smtp_connection'], ['EPIPE', 'smtp_connection'], ['ESOCKET', 'smtp_connection'],
  ['ETIMEDOUT', 'smtp_timeout'], ['ETIMEOUT', 'smtp_timeout'],
  ['EDNS', 'smtp_dns'], ['ENOTFOUND', 'smtp_dns'], ['EAI_AGAIN', 'smtp_dns'],
  ['ETLS', 'smtp_tls'], ['ERR_TLS_CERT_ALTNAME_INVALID', 'smtp_tls'],
  ['CERT_HAS_EXPIRED', 'smtp_tls'], ['DEPTH_ZERO_SELF_SIGNED_CERT', 'smtp_tls'],
  ['SELF_SIGNED_CERT_IN_CHAIN', 'smtp_tls'], ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'smtp_tls'],
  ['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'smtp_tls'],
  ['EAUTH', 'smtp_authentication'], ['EENVELOPE', 'smtp_recipient'], ['EMESSAGE', 'mail_composition'],
  ['APP_MAIL_COMPOSITION', 'mail_composition'],
])

const serviceCodes = new Map([
  ['ERR_SQLITE_ERROR', 'database_error'], ['ERR_SQLITE_CONSTRAINT', 'database_error'],
  ['EADDRINUSE', 'listen_error'], ['EACCES', 'permission_error'],
  ['APP_CONFIGURATION', 'configuration_error'],
])

export class MailCompositionError extends Error {
  code = 'APP_MAIL_COMPOSITION'
}

// Do not coerce values or invoke getters supplied by a thrown object.
function ownValue(error, key) {
  try {
    return Object.getOwnPropertyDescriptor(error, key)?.value
  } catch {
    return undefined
  }
}

function emit(level, event, fields = {}, requestId) {
  const record = { time: new Date().toISOString(), level, event, ...fields }
  if (typeof requestId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requestId)) record.requestId = requestId
  // The field names and values are constructed below, never taken from an error object.
  const line = JSON.stringify(record) + '\n'
  if (Buffer.byteLength(line) > 1024) return
  try {
    writeSync(level === 'info' ? 1 : 2, line)
  } catch {
    // A closed logging destination must not replace the original result.
  }
}

export function logMailFailure(operation, error, requestId) {
  const rawCode = ownValue(error, 'code')
  const knownCategory = mailCodes.get(rawCode) ?? serviceCodes.get(rawCode)
  const rawStatus = ownValue(error, 'responseCode')
  const smtpStatus = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : undefined
  const command = ownValue(error, 'command')
  let category = knownCategory ?? 'unknown_error'
  if (command === 'STARTTLS') category = 'smtp_tls'
  else if (!knownCategory || knownCategory === 'smtp_connection') {
    if ([530, 534, 535, 538].includes(smtpStatus)) category = 'smtp_authentication'
    else if (command === 'RCPT TO') category = 'smtp_recipient'
    else if (smtpStatus !== undefined) category = smtpStatus < 500 ? 'smtp_temporary_failure' : 'smtp_permanent_failure'
  }
  emit(category === 'smtp_temporary_failure' ? 'warn' : 'error', 'mail.send.failed', {
    operation: operations.has(operation) ? operation : 'unknown',
    category,
    ...(knownCategory && { code: rawCode }),
    ...(smtpStatus !== undefined && { smtpStatus }),
  }, requestId)
}

export function logRequestFailure(error, requestId) {
  const code = ownValue(error, 'code')
  const category = serviceCodes.get(code)
  emit('error', 'http.request.failed', { category: category ?? 'internal_error', ...(category && { code }), status: 500 }, requestId)
}

export function logStarted() {
  emit('info', 'app.started')
}

export function logFatal(error) {
  const code = ownValue(error, 'code')
  const category = serviceCodes.get(code)
  emit('error', 'app.fatal', { category: category ?? 'internal_error', ...(category && { code }) })
}
