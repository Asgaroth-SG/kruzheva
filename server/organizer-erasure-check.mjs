import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { initOrganizerErasure,sweepRevokedOrganizers,eraseOrganizer } from './organizer-erasure.mjs'
const db=new DatabaseSync(':memory:')
db.exec(`
CREATE TABLE organizer_accounts(id TEXT PRIMARY KEY,email TEXT,status TEXT,version INTEGER,revoked_at INTEGER);
CREATE TABLE organizer_tokens(account_id TEXT REFERENCES organizer_accounts(id));
CREATE TABLE organizer_sessions(account_id TEXT REFERENCES organizer_accounts(id));
CREATE TABLE personal_data_consents(purpose TEXT,reference_id TEXT);
PRAGMA foreign_keys=ON;
`)
initOrganizerErasure(db)
const now=Date.parse('2026-12-09T12:00:00Z'),day=86400000
for(const [id,status,at] of [['old','revoked',now-30*day],['recent','revoked',now-29*day],['undated','revoked',null],['active','active',now-50*day],['pending','pending',null]]) {
  db.prepare('INSERT INTO organizer_accounts VALUES (?,?,?,?,?)').run(id,id+'@example.test',status,1,at)
  for(const table of ['organizer_tokens','organizer_sessions']) db.prepare('INSERT INTO '+table+' VALUES (?)').run(id)
  db.prepare('INSERT INTO personal_data_consents VALUES (?,?)').run('organizer',id)
}
assert.deepEqual(sweepRevokedOrganizers(db,{now}),{revokedOrganizers:1,undatedOrganizers:1})
assert.equal(db.prepare('SELECT count(*) n FROM organizer_accounts').get().n,5)
db.exec('BEGIN IMMEDIATE')
sweepRevokedOrganizers(db,{now,apply:true})
db.exec('COMMIT')
assert.equal(db.prepare('SELECT count(*) n FROM organizer_accounts').get().n,4)
for(const table of ['organizer_tokens','organizer_sessions']) assert.equal(db.prepare('SELECT count(*) n FROM '+table+' WHERE account_id=?').get('old').n,0)
const active=eraseOrganizer(db,'active@example.test')
assert.throws(()=>eraseOrganizer(db,'active@example.test',{apply:true,expected:active.fingerprint}))
const preview=eraseOrganizer(db,'undated@example.test')
assert.throws(()=>eraseOrganizer(db,'undated@example.test',{apply:true,expected:'wrong'}))
assert.ok(eraseOrganizer(db,'undated@example.test',{apply:true,expected:preview.fingerprint,now}).deleted)
assert.equal(db.prepare('SELECT count(*) n FROM organizer_erasure_runs').get().n,2)
assert.deepEqual(db.prepare('SELECT id FROM organizer_accounts ORDER BY id').all().map(r=>r.id),['active','pending','recent'])
assert.equal(db.prepare("SELECT count(*) n FROM personal_data_consents WHERE reference_id IN ('old','undated')").get().n,0)
db.close()
console.log('PASS: organizer erasure, cutoff, missing dates, active guard, dependencies and audit')
