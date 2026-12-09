import { DatabaseSync } from 'node:sqlite'
import { statSync } from 'node:fs'
import { DEFAULT_EVENT_TIME_ZONE } from '../dist/assets/event-status.js'
import { runRetention } from './personal-data-retention.mjs'
const args = process.argv.slice(2)
if (args.length) throw new Error('Preview only: node server/retention-cli.mjs')
const path = process.env.DB_PATH || './data/kruzheva.sqlite'
if (!statSync(path).isFile()) throw new Error('Database not found')
const db = new DatabaseSync(path, { readOnly: true })
try {
  db.exec('PRAGMA busy_timeout=5000')
  console.log(JSON.stringify(runRetention(db, {timeZone: process.env.EVENT_TIME_ZONE || DEFAULT_EVENT_TIME_ZONE}), null, 2))
} finally { db.close() }
