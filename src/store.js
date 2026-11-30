import { DatabaseSync } from 'node:sqlite'
import { closeSync, constants, fchmodSync, fstatSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import { createHash, createHmac } from 'node:crypto'

export const digest = value => createHash('sha256').update(value).digest('hex')
export const json = JSON.stringify
export const now = () => Date.now()

function sealValue(integrityKey, purpose, value) {
  return integrityKey
    ? 'h1:' + createHmac('sha256', integrityKey).update(purpose + '\0').update(value).digest('hex')
    : digest(value)
}

export function verifyAudit(db, integrityKey, checkpoint = {}) {
  const previousByWorkspace = new Map()
  const anchored = new Set()
  for (const row of db.prepare('SELECT * FROM audit ORDER BY seq').iterate()) {
    const previous = previousByWorkspace.get(row.workspace) ?? ''
    const value = json([row.workspace, row.actor, row.account, row.event, row.target, row.trace, row.created, previous])
    const expected = row.hash.startsWith('h1:') ? sealValue(integrityKey, 'audit', value) : digest(value)
    if (row.previous !== previous || row.hash !== expected || (previous.startsWith('h1:') && !row.hash.startsWith('h1:'))) {
      throw new Error('Audit integrity verification failed.')
    }
    if (Object.hasOwn(checkpoint, row.workspace) && checkpoint[row.workspace] === row.hash) anchored.add(row.workspace)
    previousByWorkspace.set(row.workspace, row.hash)
  }
  if (Object.keys(checkpoint).some(workspace => !anchored.has(workspace))) {
    throw new Error('Audit history does not contain the saved checkpoint.')
  }
  return Object.fromEntries(previousByWorkspace)
}

export function openStore(path, integrityKey) {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const fileFlags = constants.O_RDWR | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
    for (const suffix of ['', '-wal', '-shm']) {
      let fd
      try {
        fd = openSync(path + suffix, fileFlags | (suffix ? 0 : constants.O_CREAT), 0o600)
        if (!fstatSync(fd).isFile()) throw new Error('The database must use regular files.')
        fchmodSync(fd, 0o600)
      } catch (error) {
        if (!suffix || error.code !== 'ENOENT') throw error
      } finally {
        if (fd !== undefined) closeSync(fd)
      }
    }
  }
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    PRAGMA foreign_keys=ON;
    PRAGMA trusted_schema=OFF;
    PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS installation (
      id INTEGER PRIMARY KEY CHECK(id=1), mode TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, workspace TEXT NOT NULL, name TEXT NOT NULL,
      mode TEXT NOT NULL CHECK(mode IN ('simulator','meta','manual')),
      phone_id TEXT UNIQUE, business_id TEXT, paused INTEGER NOT NULL DEFAULT 0,
      UNIQUE(workspace, id)
    );
    CREATE TABLE IF NOT EXISTS contacts (
      workspace TEXT NOT NULL, account TEXT NOT NULL, phone TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '', consent TEXT NOT NULL DEFAULT 'unknown',
      source TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL,
      last_inbound INTEGER, unread INTEGER NOT NULL DEFAULT 0, assignee TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'open', label TEXT NOT NULL DEFAULT '',
      PRIMARY KEY(account, phone), FOREIGN KEY(workspace, account) REFERENCES accounts(workspace, id)
    );
    CREATE TABLE IF NOT EXISTS consent_events (
      seq INTEGER PRIMARY KEY, account TEXT NOT NULL, phone TEXT NOT NULL,
      actor TEXT NOT NULL, consent TEXT NOT NULL CHECK(consent IN ('opted_in','opted_out','unknown')),
      source TEXT NOT NULL, effective_at INTEGER NOT NULL, recorded INTEGER NOT NULL,
      FOREIGN KEY(account, phone) REFERENCES contacts(account, phone)
    );
    CREATE INDEX IF NOT EXISTS consent_contact ON consent_events(account, phone, seq);
    CREATE TRIGGER IF NOT EXISTS consent_immutable_update BEFORE UPDATE ON consent_events
      BEGIN SELECT RAISE(ABORT, 'Consent history is append only'); END;
    CREATE TRIGGER IF NOT EXISTS consent_immutable_delete BEFORE DELETE ON consent_events
      BEGIN SELECT RAISE(ABORT, 'Consent history is append only'); END;
    CREATE TABLE IF NOT EXISTS templates (
      account TEXT NOT NULL REFERENCES accounts(id), name TEXT NOT NULL, locale TEXT NOT NULL,
      preview TEXT NOT NULL, variables INTEGER NOT NULL, PRIMARY KEY(account, name, locale)
    );
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), provider_id TEXT NOT NULL,
      kind TEXT NOT NULL, filename TEXT NOT NULL, mime TEXT NOT NULL, created INTEGER NOT NULL,
      UNIQUE(account, provider_id)
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, workspace TEXT NOT NULL, account TEXT NOT NULL, actor TEXT NOT NULL,
      idempotency TEXT NOT NULL, request_hash TEXT NOT NULL, payload TEXT NOT NULL,
      status TEXT NOT NULL, due INTEGER NOT NULL, expires INTEGER NOT NULL,
      created INTEGER NOT NULL, updated INTEGER NOT NULL, attempt INTEGER NOT NULL DEFAULT 0,
      outcome TEXT, provider_id TEXT, approval_hash TEXT, reviewer TEXT, approval_expires INTEGER,
      UNIQUE(workspace, actor, idempotency), UNIQUE(account, provider_id),
      FOREIGN KEY(workspace, account) REFERENCES accounts(workspace, id)
    );
    CREATE INDEX IF NOT EXISTS jobs_queue ON jobs(status, due);
    CREATE TABLE IF NOT EXISTS messages (
      account TEXT NOT NULL REFERENCES accounts(id), id TEXT NOT NULL, phone TEXT NOT NULL,
      direction TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL,
      state TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(account, id)
    );
    CREATE INDEX IF NOT EXISTS messages_thread ON messages(account, phone, created);
    CREATE TABLE IF NOT EXISTS receipts (
      account TEXT NOT NULL REFERENCES accounts(id), provider_id TEXT NOT NULL,
      state TEXT NOT NULL, event_at INTEGER NOT NULL, recipient TEXT NOT NULL,
      PRIMARY KEY(account, provider_id, state, event_at, recipient)
    );
    CREATE TABLE IF NOT EXISTS attempts (
      job TEXT NOT NULL REFERENCES jobs(id), number INTEGER NOT NULL,
      started INTEGER NOT NULL, ended INTEGER, retry_at INTEGER, outcome TEXT, PRIMARY KEY(job, number)
    );
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT NOT NULL, version INTEGER NOT NULL, account TEXT NOT NULL REFERENCES accounts(id),
      name TEXT NOT NULL, definition TEXT NOT NULL, status TEXT NOT NULL,
      PRIMARY KEY(id, version)
    );
    CREATE TABLE IF NOT EXISTS settings (
      workspace TEXT PRIMARY KEY, stopped INTEGER NOT NULL DEFAULT 0,
      retention_days INTEGER NOT NULL DEFAULT 90
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, actor TEXT NOT NULL, workspace TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_authorizations (
      token TEXT PRIMARY KEY REFERENCES sessions(token) ON DELETE CASCADE,
      fingerprint TEXT NOT NULL, last_seen INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS used_totp (
      actor TEXT NOT NULL, step INTEGER NOT NULL, PRIMARY KEY(actor, step)
    );
    CREATE TABLE IF NOT EXISTS login_limits (
      bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit (
      seq INTEGER PRIMARY KEY, workspace TEXT NOT NULL, actor TEXT NOT NULL,
      account TEXT, event TEXT NOT NULL, target TEXT, trace TEXT,
      created INTEGER NOT NULL, previous TEXT NOT NULL, hash TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_workspace ON audit(workspace, seq);
    CREATE TRIGGER IF NOT EXISTS audit_immutable_update BEFORE UPDATE ON audit
      BEGIN SELECT RAISE(ABORT, 'Audit is append only'); END;
    CREATE TRIGGER IF NOT EXISTS audit_immutable_delete BEFORE DELETE ON audit
      BEGIN SELECT RAISE(ABORT, 'Audit is append only'); END;
  `)
  const get = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  const seal = (purpose, value) => sealValue(integrityKey, purpose, value)
  const verify = checkpoint => verifyAudit(db, integrityKey, checkpoint)

  function audit(workspace, actor, event, { account = null, target = null, trace = null } = {}) {
    const previous = get('SELECT hash FROM audit WHERE workspace=? ORDER BY seq DESC LIMIT 1', workspace)?.hash ?? ''
    const values = [workspace, actor, account, event, target, trace, now(), previous]
    run('INSERT INTO audit(workspace,actor,account,event,target,trace,created,previous,hash) VALUES (?,?,?,?,?,?,?,?,?)',
      ...values, seal('audit', json(values)))
  }

  try { verify() } catch (error) { db.close(); throw error }
  return { db, get, all, run, transaction, audit, seal, verifyAudit: verify }
}
