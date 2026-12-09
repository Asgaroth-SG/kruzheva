import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { initRetention, runRetention } from './personal-data-retention.mjs'
const db = new DatabaseSync(':memory:')
db.exec(`
CREATE TABLE workspace(id INTEGER PRIMARY KEY,value TEXT);
CREATE TABLE reservations(id TEXT PRIMARY KEY,event_id TEXT,value TEXT);
CREATE TABLE pending_invitations(id TEXT PRIMARY KEY,expires_at INTEGER,issued INTEGER);
CREATE TABLE personal_data_consents(purpose TEXT,reference_id TEXT);
CREATE TABLE rate_limits(at INTEGER);
CREATE TABLE organizer_accounts(id TEXT PRIMARY KEY,status TEXT,revoked_at INTEGER);
`)
for (const table of ['ticket_links','booking_links','cancellation_mail_jobs','checkout_mail_jobs','invitation_email_checks','recovery_challenges','seat_holds']) db.exec('CREATE TABLE '+table+'(reservation_id TEXT,expires_at INTEGER)')
initRetention(db)
const now = Date.parse('2026-12-09T12:00:00Z')
const events = [
 {id:'old',published:{date:'2026-10-01',time:'10:00',endDate:'2026-10-01',endTime:'12:00'}},
 {id:'recent',published:{date:'2026-12-08',time:'10:00',endDate:'2026-12-08',endTime:'12:00'}},
 {id:'future',published:{date:'2027-01-01',time:'10:00',endDate:'2027-01-01',endTime:'12:00'}},
 {id:'unknown',published:{date:'2026-01-01',time:'10:00'}},
 {id:'draft',date:'2026-01-01',time:'10:00',endDate:'2026-01-01',endTime:'12:00'}
]
db.prepare('INSERT INTO workspace VALUES (1,?)').run(JSON.stringify({events}))
for (const {id} of events) {
 db.prepare('INSERT INTO reservations VALUES (?,?,?)').run(id,id,JSON.stringify({places:[{id:'one'},{id:'two'}],guest:'Synthetic'}))
 db.prepare('INSERT INTO personal_data_consents VALUES (?,?)').run('viewer',id)
 db.prepare('INSERT INTO ticket_links VALUES (?,?)').run(id,now+1000)
}
db.prepare('INSERT INTO pending_invitations VALUES (?,?,0)').run('expired',now-86400000)
db.prepare('INSERT INTO pending_invitations VALUES (?,?,0)').run('active',now-1000)
db.prepare('INSERT INTO personal_data_consents VALUES (?,?)').run('viewer','expired')
db.prepare('INSERT INTO pending_invitations VALUES (?,?,1)').run('orphan-issued',now-86400000)
db.prepare('INSERT INTO personal_data_consents VALUES (?,?)').run('viewer','orphan-issued')
db.prepare('INSERT INTO pending_invitations VALUES (?,?,1)').run('future',now-86400000)
const opts={now,timeZone:'UTC'}
assert.deepEqual(runRetention(db,opts),{pending:1,reservations:1,invitations:2,events:1,revokedOrganizers:0,undatedOrganizers:0})
assert.equal(db.prepare('SELECT count(*) n FROM reservations').get().n,5)
assert.equal(db.prepare('SELECT count(*) n FROM personal_data_retention_runs').get().n,0)
assert.deepEqual(runRetention(db,{...opts,apply:true}),{pending:1,reservations:1,invitations:2,events:1,revokedOrganizers:0,undatedOrganizers:0})
assert.deepEqual(db.prepare('SELECT id FROM reservations ORDER BY id').all().map(r=>r.id),['draft','future','recent','unknown'])
assert.equal(db.prepare("SELECT count(*) n FROM ticket_links WHERE reservation_id='old'").get().n,0)
assert.equal(db.prepare("SELECT count(*) n FROM personal_data_consents WHERE reference_id IN ('old','expired')").get().n,0)
assert.equal(db.prepare('SELECT invitation_count FROM archived_event_totals').get().invitation_count,2)
assert.equal(db.prepare('SELECT count(*) n FROM pending_invitations').get().n,1)
assert.equal(db.prepare("SELECT count(*) n FROM personal_data_consents WHERE reference_id='orphan-issued'").get().n,0)
assert.equal(db.prepare("SELECT count(*) n FROM personal_data_consents WHERE reference_id='future'").get().n,1)
assert.equal(runRetention(db,{...opts,apply:true}).reservations,0)
assert.equal(db.prepare('SELECT count(*) n FROM personal_data_retention_runs').get().n,1)
db.close()
console.log('PASS: retention preview, expiry, safe event selection, aggregate counts and idempotence')
