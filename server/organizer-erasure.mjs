import { createHash, randomUUID } from 'node:crypto'
import { normalizeMailbox } from './mailbox.mjs'

const day = 86400000
export function initOrganizerErasure(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS organizer_erasure_runs (
    id TEXT PRIMARY KEY, completed_at INTEGER NOT NULL,
    account_count INTEGER NOT NULL, method TEXT NOT NULL
  )`)
}
function removeRevoked(db,id) {
  db.prepare('DELETE FROM organizer_tokens WHERE account_id=?').run(id)
  db.prepare('DELETE FROM organizer_sessions WHERE account_id=?').run(id)
  db.prepare("DELETE FROM personal_data_consents WHERE purpose='organizer' AND reference_id=?").run(id)
  if (db.prepare("DELETE FROM organizer_accounts WHERE id=? AND status='revoked'").run(id).changes !== 1)
    throw new Error('Account changed')
}
// Called within the retention transaction. Missing dates are never inferred.
export function sweepRevokedOrganizers(db,{now=Date.now(),apply=false}={}) {
  const rows=db.prepare("SELECT id FROM organizer_accounts WHERE status='revoked' AND revoked_at IS NOT NULL AND revoked_at<=?").all(now-30*day)
  const undated=db.prepare("SELECT COUNT(*) AS n FROM organizer_accounts WHERE status='revoked' AND revoked_at IS NULL").get().n
  if(apply && rows.length) {
    for(const row of rows) removeRevoked(db,row.id)
    db.prepare('INSERT INTO organizer_erasure_runs VALUES (?,?,?,?)').run(randomUUID(),now,rows.length,'retention')
  }
  return {revokedOrganizers:rows.length,undatedOrganizers:undated}
}
export function eraseOrganizer(db,input,{apply=false,expected,now=Date.now()}={}) {
  const email=normalizeMailbox(input)
  if(!email) throw new Error('Invalid email')
  db.exec(apply?'BEGIN IMMEDIATE':'BEGIN')
  try {
    const row=db.prepare('SELECT id,email,status,version,revoked_at FROM organizer_accounts WHERE email=?').get(email)
    const result={found:Boolean(row),revoked:row?.status==='revoked',revokedAt:row?.revoked_at??null}
    const fingerprint=createHash('sha256').update(JSON.stringify(row??null)).digest('hex')
    if(!apply) {db.exec('ROLLBACK');return {...result,fingerprint}}
    if(!result.revoked || expected!==fingerprint) throw new Error('Account not revoked or changed')
    removeRevoked(db,row.id)
    const operationId=randomUUID()
    db.prepare('INSERT INTO organizer_erasure_runs VALUES (?,?,?,?)').run(operationId,now,1,'individual')
    db.exec('COMMIT')
    return {deleted:true,operationId}
  } catch(error) {db.exec('ROLLBACK');throw error}
}
