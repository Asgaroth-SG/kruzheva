import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { createConsentStore, consentVersion } from './personal-data-consents.mjs'
const db = new DatabaseSync(':memory:')
db.exec('PRAGMA foreign_keys=ON')
const consents = createConsentStore(db, { now: () => 123456 })
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM personal_data_consents').get().n, 0)
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM personal_data_documents').get().n, 3)
for (const purpose of ['viewer','support','organizer']) {
  assert.equal(consents.accepts(purpose, true, consentVersion), true)
  for (const value of [false, null, undefined, 'true', 1]) assert.equal(consents.accepts(purpose, value, consentVersion), false)
  assert.equal(consents.accepts(purpose, true, 'old'), false)
  assert.equal(consents.accepts(purpose, true, undefined), false)
  consents.record(purpose, 'reference-' + purpose)
}
assert.equal(consents.accepts('unknown', true, consentVersion), false)
const records = db.prepare('SELECT c.*,d.document_html FROM personal_data_consents c JOIN personal_data_documents d USING(purpose,document_version,document_hash)').all()
assert.equal(records.length,3)
for(const record of records) {
  assert.equal(record.accepted_at,123456)
  assert.equal(record.document_hash,createHash('sha256').update(record.document_html).digest('hex'))
  assert.equal(record.reference_id,'reference-'+record.purpose)
}
db.exec('BEGIN IMMEDIATE')
consents.record('viewer','rollback-test')
db.exec('ROLLBACK')
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM personal_data_consents').get().n,3)
createConsentStore(db)
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM personal_data_consents').get().n,3)
assert.throws(()=>consents.record('unknown','ref'))
db.close()
console.log('PASS: consent archive, version, strict acceptance, reference and rollback')
