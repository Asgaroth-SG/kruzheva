// Treat input as one plain mailbox, not an address list or a display name.
// Keep ASCII addresses supported consistently by the current recovery flow.
const mailbox = /^[a-z0-9_!#$%&'*+/=?^\x60{|}~-]+(?:\.[a-z0-9_!#$%&'*+/=?^\x60{|}~-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/

export function normalizeMailbox(value) {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) return ''
  const address = value.trim().toLowerCase()
  const at = address.indexOf('@')
  if (address.length > 254 || at < 1 || at > 64 || !mailbox.test(address)) return ''
  return address.slice(at + 1).split('.').every(label => label.length <= 63) ? address : ''
}
