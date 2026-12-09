import { createHash, randomUUID } from 'node:crypto'
import { normalizeMailbox } from './mailbox.mjs'
import { getEventTiming } from '../dist/assets/event-status.js'

export function initErasure(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS personal_data_erasure_runs (
    id TEXT PRIMARY KEY, completed_at INTEGER NOT NULL,
    reservations INTEGER NOT NULL, pending INTEGER NOT NULL,
    recovery INTEGER NOT NULL, invitations INTEGER NOT NULL
  )`)
}

// This tool addresses viewer records only. A matching recovery email is not
// sufficient proof that the underlying reservation belongs to the requester.
export function eraseViewer(db, input, { timeZone, now = Date.now(), apply = false, expected } = {}) {
  const email = normalizeMailbox(input)
  if (!email || !timeZone) throw new Error('Invalid viewer erasure input')
  db.exec(apply ? 'BEGIN IMMEDIATE' : 'BEGIN')
  try {
    const reservations = db.prepare('SELECT id,event_id,value FROM reservations ORDER BY id').all()
    const pending = db.prepare('SELECT id,event_id,hold_token,expires_at,issued,value FROM pending_invitations ORDER BY id').all()
    const matching = row => normalizeMailbox(JSON.parse(row.value).email) === email
    const saved = reservations.filter(matching)
    const pendingMatches = pending.filter(matching)
    const savedIds = new Set(saved.map(r => r.id))
    const allSavedIds = new Set(reservations.map(r => r.id))
    // Never delete a reservation identified only by a stale pending email.
    const orphanPending = pendingMatches.filter(r => !allSavedIds.has(r.id))
    const linkedPending = pending.filter(r => savedIds.has(r.id))
    const selectedPending = [...orphanPending, ...linkedPending]
    const recovery = db.prepare('SELECT token_hash FROM recovery_challenges WHERE lower(trim(email))=? ORDER BY token_hash').all(email)
    const workspace = JSON.parse(db.prepare('SELECT value FROM workspace WHERE id=1').get().value)
    const events = new Map(workspace.events.map(e => [e.id,e.published]))
    const counts = {
      reservations: saved.length, pending: selectedPending.length, recovery: recovery.length,
      invitations: saved.reduce((n,r) => n + JSON.parse(r.value).places.length,0),
      potentiallyActive: saved.filter(r => {
        const end = getEventTiming(events.get(r.event_id),timeZone).endsAt
        return !Number.isFinite(end) || end > now
      }).length + orphanPending.filter(r => !r.issued && r.expires_at > now).length,
      excludedStalePending: pendingMatches.filter(r => allSavedIds.has(r.id) && !savedIds.has(r.id)).length
    }
    const fingerprint = createHash('sha256').update(JSON.stringify([saved,selectedPending,recovery,[...events],counts])).digest('hex')
    if (!apply) { db.exec('ROLLBACK'); return { ...counts, fingerprint } }
    if (expected !== fingerprint) throw new Error('Preview changed')
    if (counts.potentiallyActive || counts.excludedStalePending) throw new Error('Active or conflicting invitations require manual resolution')
    if (!counts.reservations && !counts.pending && !counts.recovery) { db.exec('COMMIT'); return counts }
    const ids = new Set([...savedIds,...selectedPending.map(r => r.id)])
    for (const id of ids) {
      for (const table of ['ticket_links','booking_links','cancellation_mail_jobs','checkout_mail_jobs','invitation_email_checks'])
        db.prepare('DELETE FROM '+table+' WHERE reservation_id=?').run(id)
      db.prepare("DELETE FROM personal_data_consents WHERE purpose='viewer' AND reference_id=?").run(id)
    }
    for (const row of selectedPending) {
      db.prepare('DELETE FROM seat_holds WHERE event_id=? AND token=?').run(row.event_id,row.hold_token)
      db.prepare('DELETE FROM pending_invitations WHERE id=?').run(row.id)
    }
    for (const row of saved) {
      const seats = JSON.parse(row.value).places.length
      db.prepare(`INSERT INTO archived_event_totals VALUES (?,?,?)
        ON CONFLICT(event_id) DO UPDATE SET reservation_count=reservation_count+excluded.reservation_count,
        invitation_count=invitation_count+excluded.invitation_count`).run(row.event_id,1,seats)
      db.prepare('DELETE FROM reservations WHERE id=?').run(row.id)
    }
    db.prepare('DELETE FROM recovery_challenges WHERE lower(trim(email))=?').run(email)
    const operationId = randomUUID()
    db.prepare('INSERT INTO personal_data_erasure_runs VALUES (?,?,?,?,?,?)')
      .run(operationId,now,counts.reservations,counts.pending,counts.recovery,counts.invitations)
    db.exec('COMMIT')
    return {...counts,operationId}
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
