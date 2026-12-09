import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const consentVersion = '1.0'
const slugs = Object.freeze({ viewer: 'consent', support: 'consent-support', organizer: 'organizer-consent' })
export function createConsentStore(db, { now = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS personal_data_documents (
      purpose TEXT NOT NULL, document_version TEXT NOT NULL,
      document_hash TEXT NOT NULL, document_html TEXT NOT NULL,
      PRIMARY KEY(purpose, document_version),
      UNIQUE(purpose, document_version, document_hash)
    );
    CREATE TABLE IF NOT EXISTS personal_data_consents (
      id TEXT PRIMARY KEY, purpose TEXT NOT NULL, document_version TEXT NOT NULL,
      document_hash TEXT NOT NULL, accepted_at INTEGER NOT NULL,
      reference_id TEXT NOT NULL,
      FOREIGN KEY(purpose, document_version, document_hash)
        REFERENCES personal_data_documents(purpose, document_version, document_hash)
    );
    CREATE INDEX IF NOT EXISTS personal_data_consents_reference ON personal_data_consents(purpose,reference_id);
  `)
  const documents = new Map()
  for (const [purpose, slug] of Object.entries(slugs)) {
    const html = readFileSync(new URL('../dist/' + slug + '.html', import.meta.url), 'utf8')
    const main = html.match(/<main\b[^>]*class="[^"]*\blegal-document\b[^"]*"[^>]*>([\s\S]*?)<nav class="legal-related"/)?.[1]?.trim().replace(/\r\n/g, '\n')
    if (!main || !main.includes('Редакция ' + consentVersion + '</p>'))
      throw new Error('Invalid consent document: ' + purpose)
    const hash = createHash('sha256').update(main).digest('hex')
    const previous = db.prepare('SELECT document_hash FROM personal_data_documents WHERE purpose=? AND document_version=?').get(purpose, consentVersion)
    if (previous && previous.document_hash !== hash)
      throw new Error('Consent document changed without a new version: ' + purpose)
    db.prepare('INSERT OR IGNORE INTO personal_data_documents VALUES (?,?,?,?)').run(purpose, consentVersion, hash, main)
    documents.set(purpose, hash)
  }
  return {
    accepts(purpose, accepted, version) {
      return documents.has(purpose) && accepted === true && version === consentVersion
    },
    record(purpose, reference) {
      if (!documents.has(purpose) || typeof reference !== 'string' || !reference)
        throw new Error('Invalid consent reference')
      db.prepare('INSERT INTO personal_data_consents VALUES (?,?,?,?,?,?)')
        .run(randomUUID(), purpose, consentVersion, documents.get(purpose), now(), reference)
    },
  }
}
