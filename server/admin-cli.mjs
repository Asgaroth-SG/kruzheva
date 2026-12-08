import { statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { createInterface } from 'node:readline'
import { stdin, stdout } from 'node:process'
import { createOrganizerStore, AccountError } from './organizer-accounts.mjs'
import { mailEnabled, sendOrganizerLinkMail } from './mailer.mjs'

let db
try {
  const [command, ...args] = process.argv.slice(2)
  if (args.length || !['invite', 'resend', 'list', 'reset', 'revoke', 'restore'].includes(command))
    throw new AccountError(400, 'Использование: node server/admin-cli.mjs invite|resend|list|reset|revoke|restore')
  if (!['migrate', 'accounts'].includes(process.env.ORGANIZER_AUTH_MODE))
    throw new AccountError(400, 'Сначала включите ORGANIZER_AUTH_MODE=migrate или accounts.')
  const path = process.env.DB_PATH || './data/kruzheva.sqlite'
  let exists = false
  try { exists = statSync(path).isFile() } catch { /* do not create a new DB by accident */ }
  if (!exists) throw new AccountError(400, 'Не найдена действующая база сайта. Проверьте DB_PATH и контейнер.')
  db = new DatabaseSync(path)
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;')
  if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='workspace'").get())
    throw new AccountError(400, 'Указанный файл не похож на базу сайта.')
  const accounts = createOrganizerStore(db, { origin: process.env.SITE_ORIGIN })
  if (command === 'list') {
    for (const { email, status, created_at } of accounts.list())
      stdout.write(`${email}\t${status}\t${new Date(created_at).toISOString()}\n`)
  } else {
    if (command !== 'revoke' && !mailEnabled) throw new AccountError(400, 'SMTP не включён в настройках контейнера.')
    stdout.write('Электронная почта организатора: ')
    const input = createInterface({ input: stdin, crlfDelay: Infinity })
    let email = ''
    try { for await (const line of input) { email = line; break } }
    finally { input.close() }
    const message = accounts.adminLink(command, email)
    if (message) {
      try { await sendOrganizerLinkMail(message) }
      catch {
        accounts.sendFailed(message.digest)
        throw new AccountError(503, 'SMTP не подтвердил отправку. Проверьте SMTP и повторите через resend или reset.')
      }
      stdout.write('SMTP принял письмо к отправке.\n')
    } else stdout.write('Доступ заблокирован, сеансы завершены.\n')
  }
} catch (error) {
  // Do not print stacks, SQLite parameters, transport responses or message bodies.
  console.error(error instanceof AccountError ? error.message : 'Операция не выполнена. Проверьте конфигурацию сервера и состояние базы.')
  process.exitCode = 1
} finally { db?.close() }
