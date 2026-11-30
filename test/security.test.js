import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { openStore } from '../src/store.js'

test('audit verification checks legacy rows, keyed rows, historical checkpoints and private database files', t => {
  const dir = mkdtempSync(join(tmpdir(), 'whatsapp-audit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'workspace.sqlite')
  const legacy = openStore(path)
  legacy.transaction(() => legacy.audit('alpha', 'owner', 'legacy.event'))
  const oldCheckpoint = legacy.verifyAudit()
  legacy.db.close()

  const key = Buffer.alloc(32, 70)
  const secured = openStore(path, key)
  try {
    secured.transaction(() => secured.audit('alpha', 'owner', 'verified.event'))
    const heads = secured.verifyAudit(oldCheckpoint)
    assert.match(heads.alpha, /^h1:/)
    for (const suffix of ['', '-wal', '-shm']) assert.equal(statSync(path + suffix).mode & 0o777, 0o600)
    assert.throws(() => secured.verifyAudit({ alpha: 'h1:' + '0'.repeat(64) }), /checkpoint/)
    const verification = spawnSync(process.execPath, ['src/verify-audit.js', path], {
      env: { ...process.env, INTEGRITY_KEY: key.toString('hex') }, encoding: 'utf8'
    })
    assert.equal(verification.status, 0, verification.stderr)
    assert.deepEqual(JSON.parse(verification.stdout), heads)

    // The offline verifier also checks records restored by a database administrator.
    secured.db.exec('DROP TRIGGER audit_immutable_update')
    secured.run("UPDATE audit SET event='tampered.event' WHERE event='verified.event'")
    assert.throws(() => secured.verifyAudit(), /integrity/)
  } finally {
    secured.db.close()
  }
  assert.throws(() => openStore(path, key), /integrity/)
})
