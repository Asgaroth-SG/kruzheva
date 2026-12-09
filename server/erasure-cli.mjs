import { DatabaseSync } from 'node:sqlite'
import { statSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { DEFAULT_EVENT_TIME_ZONE } from '../dist/assets/event-status.js'
import { normalizeMailbox } from './mailbox.mjs'
import { initErasure, eraseViewer } from './personal-data-erasure.mjs'
let db, rl
try {
  if (!stdin.isTTY || !stdout.isTTY || process.argv.length !== 2)
    throw new Error('Interactive terminal required')
  const path = process.env.DB_PATH || './data/kruzheva.sqlite'
  if (!statSync(path).isFile()) throw new Error('Database missing')
  db = new DatabaseSync(path)
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;')
  if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='archived_event_totals'").get())
    throw new Error('Database schema not ready')
  initErasure(db)
  rl = createInterface({input:stdin,output:stdout})
  const email = normalizeMailbox(await rl.question('Электронная почта зрителя: '))
  const timeZone = process.env.EVENT_TIME_ZONE || DEFAULT_EVENT_TIME_ZONE
  const preview = eraseViewer(db,email,{timeZone})
  const { fingerprint,...counts } = preview
  console.log(JSON.stringify(counts,null,2))
  if (counts.potentiallyActive || counts.excludedStalePending) {
    console.log('Удаление заблокировано: сначала разрешите вопрос с действующими или конфликтующими приглашениями.')
  } else if (counts.reservations || counts.pending || counts.recovery) {
    console.log('Проверьте личность заявителя, основания удаления и отсутствие обязательства дальнейшего хранения. Почта и внешние копии не удаляются.')
    const confirm = await rl.question('Для удаления записей из SQLite введите DELETE: ')
    if (confirm === 'DELETE') {
      console.log(JSON.stringify(eraseViewer(db,email,{timeZone,apply:true,expected:fingerprint}),null,2))
      console.log('Операция в SQLite завершена. Отдельно обработайте почту, копии и подтверждение уничтожения.')
    } else console.log('Удаление отменено.')
  }
} catch {
  console.error('Операция не выполнена. Проверьте конфигурацию, адрес, состояние базы и повторите предварительный просмотр.')
  process.exitCode = 1
} finally { rl?.close(); db?.close() }
