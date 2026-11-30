import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { verifyAudit } from './store.js'

const [path, checkpointPath] = process.argv.slice(2)
try {
  if (!path) throw new Error('Usage: npm run --silent verify-audit -- DATABASE [CHECKPOINT_JSON]')
  const key = process.env.INTEGRITY_KEY
  if (key && !/^[a-f0-9]{64}$/.test(key)) throw new Error('INTEGRITY_KEY must be 32 bytes encoded as lowercase hex.')
  const checkpoint = checkpointPath ? JSON.parse(readFileSync(checkpointPath, 'utf8')) : {}
  if (!checkpoint || Array.isArray(checkpoint) || typeof checkpoint !== 'object' ||
      Object.values(checkpoint).some(hash => typeof hash !== 'string' || !/^(?:h1:)?[a-f0-9]{64}$/.test(hash))) {
    throw new Error('Invalid audit checkpoint JSON.')
  }
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    console.log(JSON.stringify(verifyAudit(db, key && Buffer.from(key, 'hex'), checkpoint), null, 2))
  } finally {
    db.close()
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
