import { getEventTiming } from '../dist/assets/event-status.js'
import { initOrganizerErasure, sweepRevokedOrganizers } from './organizer-erasure.mjs'
const day = 86400000
export function initRetention(db) {
  initOrganizerErasure(db)
  db.exec(`
    CREATE TABLE IF NOT EXISTS personal_data_retention_runs (
      id INTEGER PRIMARY KEY, completed_at INTEGER NOT NULL,
      pending_count INTEGER NOT NULL, reservation_count INTEGER NOT NULL,
      invitation_count INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archived_event_totals (
      event_id TEXT PRIMARY KEY, reservation_count INTEGER NOT NULL,
      invitation_count INTEGER NOT NULL
    );
  `)
}
export function runRetention(db, { timeZone, now = Date.now(), apply = false } = {}) {
  if (!Number.isSafeInteger(now) || !timeZone) throw new Error('Invalid retention clock')
  db.exec(apply ? 'BEGIN IMMEDIATE' : 'BEGIN')
  try {
    const workspace = JSON.parse(db.prepare('SELECT value FROM workspace WHERE id=1').get().value)
    const eligible = new Set()
    for (const event of workspace.events) {
      // Never infer an end date from a start date or an unpublished draft.
      const published = event.published
      const end = getEventTiming(published, timeZone).endsAt
      if (Number.isFinite(end) && end <= now - 30 * day) eligible.add(event.id)
    }
    const expired = db.prepare('SELECT id FROM pending_invitations WHERE expires_at<=? AND issued=0').all(now-day)
    const completed = db.prepare('SELECT id,event_id,value FROM reservations').all().filter(row => eligible.has(row.event_id))
    const counts = { pending: expired.length, reservations: completed.length, invitations: 0, events: eligible.size }
    const totals = new Map()
    for (const row of completed) {
      const places = JSON.parse(row.value).places
      if (!Array.isArray(places)) throw new Error('Invalid reservation places')
      const total = totals.get(row.event_id) || { reservations: 0, invitations: 0 }
      total.reservations++; total.invitations += places.length
      totals.set(row.event_id,total)
      counts.invitations += places.length
    }
    if (apply) {
      for (const row of expired) {
        db.prepare('DELETE FROM pending_invitations WHERE id=? AND issued=0').run(row.id)
        // Do not remove evidence attached to an existing reservation.
        db.prepare("DELETE FROM personal_data_consents WHERE purpose='viewer' AND reference_id=? AND NOT EXISTS (SELECT 1 FROM reservations WHERE id=?)").run(row.id,row.id)
      }
      for (const row of completed) {
        for (const table of ['ticket_links','booking_links','cancellation_mail_jobs','checkout_mail_jobs','invitation_email_checks']) {
          db.prepare('DELETE FROM '+table+' WHERE reservation_id=?').run(row.id)
        }
        db.prepare('DELETE FROM pending_invitations WHERE id=?').run(row.id)
        db.prepare("DELETE FROM personal_data_consents WHERE purpose='viewer' AND reference_id=?").run(row.id)
        db.prepare('DELETE FROM reservations WHERE id=?').run(row.id)
      }
      // Issued checkout rows duplicate reservation PII; expired ones can be removed
      // without changing the saved invitation or its consent evidence.
      const issuedExpired = db.prepare('SELECT id FROM pending_invitations WHERE issued=1 AND expires_at<=?').all(now-day)
      db.prepare('DELETE FROM pending_invitations WHERE issued=1 AND expires_at<=?').run(now-day)
      for (const row of issuedExpired)
        db.prepare("DELETE FROM personal_data_consents WHERE purpose='viewer' AND reference_id=? AND NOT EXISTS (SELECT 1 FROM reservations WHERE id=?)").run(row.id,row.id)
      for (const table of ['ticket_links','booking_links','invitation_email_checks','recovery_challenges','seat_holds']) {
        db.prepare('DELETE FROM '+table+' WHERE expires_at<=?').run(now)
      }
      db.prepare('DELETE FROM rate_limits WHERE at<?').run(now-1800000)
      for (const [id,total] of totals) db.prepare(`
        INSERT INTO archived_event_totals VALUES (?,?,?)
        ON CONFLICT(event_id) DO UPDATE SET
          reservation_count=reservation_count+excluded.reservation_count,
          invitation_count=invitation_count+excluded.invitation_count
      `).run(id,total.reservations,total.invitations)
      if (counts.pending || counts.reservations) db.prepare(
        'INSERT INTO personal_data_retention_runs(completed_at,pending_count,reservation_count,invitation_count) VALUES (?,?,?,?)'
      ).run(now,counts.pending,counts.reservations,counts.invitations)
    }
    Object.assign(counts,sweepRevokedOrganizers(db,{now,apply}))
    db.exec(apply ? 'COMMIT' : 'ROLLBACK')
    return counts
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
