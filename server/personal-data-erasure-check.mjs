import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { initRetention } from './personal-data-retention.mjs'
import { initErasure, eraseViewer } from './personal-data-erasure.mjs'
const db = new DatabaseSync(':memory:')
db.exec(`
CREATE TABLE workspace(id INTEGER PRIMARY KEY,value TEXT);
CREATE TABLE reservations(id TEXT PRIMARY KEY,event_id TEXT,value TEXT);
CREATE TABLE pending_invitations(id TEXT PRIMARY KEY,event_id TEXT,hold_token TEXT,expires_at INTEGER,issued INTEGER,value TEXT);
CREATE TABLE personal_data_consents(purpose TEXT,reference_id TEXT);
CREATE TABLE recovery_challenges(token_hash TEXT,email TEXT);
CREATE TABLE seat_holds(event_id TEXT,token TEXT);
`)
for(const table of ['ticket_links','booking_links','cancellation_mail_jobs','checkout_mail_jobs','invitation_email_checks']) db.exec('CREATE TABLE '+table+'(reservation_id TEXT)')
initRetention(db);initErasure(db)
const now=Date.parse('2026-12-09T12:00:00Z'), timeZone='UTC'
const events=[{id:'old',published:{date:'2026-10-01',time:'10:00',endDate:'2026-10-01',endTime:'12:00'}},{id:'future',published:{date:'2027-01-01',time:'10:00',endDate:'2027-01-01',endTime:'12:00'}}]
db.prepare('INSERT INTO workspace VALUES (1,?)').run(JSON.stringify({events}))
const insert=db.prepare('INSERT INTO reservations VALUES (?,?,?)')
const data=email=>JSON.stringify({email,places:[{id:'seat'}]})
insert.run('one','old',data('a@example.test'));insert.run('two','future',data('b@example.test'))
db.prepare('INSERT INTO pending_invitations VALUES (?,?,?,?,?,?)').run('pending','old','hold',now-1,0,data('a@example.test'))
db.prepare('INSERT INTO seat_holds VALUES (?,?)').run('old','hold')
db.prepare('INSERT INTO recovery_challenges VALUES (?,?)').run('hash','a@example.test')
db.prepare('INSERT INTO personal_data_consents VALUES (?,?)').run('viewer','one')
db.prepare('INSERT INTO personal_data_consents VALUES (?,?)').run('viewer','pending')
db.prepare('INSERT INTO ticket_links VALUES (?)').run('one')
const opts={now,timeZone}
const preview=eraseViewer(db,'A@example.test',opts)
assert.equal(preview.reservations,1);assert.equal(preview.pending,1);assert.equal(preview.potentiallyActive,0)
assert.equal(db.prepare('SELECT count(*) n FROM reservations').get().n,2)
assert.throws(()=>eraseViewer(db,'a@example.test',{...opts,apply:true,expected:'bad'}))
const blocked=eraseViewer(db,'b@example.test',opts)
assert.equal(blocked.potentiallyActive,1)
assert.throws(()=>eraseViewer(db,'b@example.test',{...opts,apply:true,expected:blocked.fingerprint}))
const result=eraseViewer(db,'a@example.test',{...opts,apply:true,expected:preview.fingerprint})
assert.ok(result.operationId)
assert.equal(db.prepare('SELECT id FROM reservations').get().id,'two')
for(const table of ['pending_invitations','seat_holds','recovery_challenges','personal_data_consents','ticket_links']) assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0)
assert.equal(db.prepare('SELECT invitation_count FROM archived_event_totals').get().invitation_count,1)
assert.equal(db.prepare('SELECT count(*) n FROM personal_data_erasure_runs').get().n,1)
db.close()
console.log('PASS: viewer erasure preview, active guard, fingerprint, dependent records and aggregate audit')
