import hashlib
import hmac
import json
import os
import sqlite3
import stat
import time
from contextlib import contextmanager
from pathlib import Path


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def now_ms():
    return time.time_ns() // 1_000_000


SCHEMA = """
CREATE TABLE IF NOT EXISTS installation (id INTEGER PRIMARY KEY CHECK(id=1), mode TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL, name TEXT NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('simulator','meta','manual')),
    phone_id TEXT UNIQUE, business_id TEXT, paused INTEGER NOT NULL DEFAULT 0,
    UNIQUE(workspace,id)
);
CREATE TABLE IF NOT EXISTS contacts (
    workspace TEXT NOT NULL, account TEXT NOT NULL, phone TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '', consent TEXT NOT NULL DEFAULT 'unknown', source TEXT NOT NULL DEFAULT '',
    updated INTEGER NOT NULL, last_inbound INTEGER, unread INTEGER NOT NULL DEFAULT 0,
    assignee TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'open', label TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(account,phone), FOREIGN KEY(workspace,account) REFERENCES accounts(workspace,id)
);
CREATE TABLE IF NOT EXISTS consent_events (
    seq INTEGER PRIMARY KEY, account TEXT NOT NULL, phone TEXT NOT NULL, actor TEXT NOT NULL,
    consent TEXT NOT NULL, source TEXT NOT NULL, effective_at INTEGER NOT NULL, recorded INTEGER NOT NULL,
    FOREIGN KEY(account,phone) REFERENCES contacts(account,phone)
);
CREATE INDEX IF NOT EXISTS consent_contact ON consent_events(account,phone,seq);
CREATE TRIGGER IF NOT EXISTS consent_immutable_update BEFORE UPDATE ON consent_events
    BEGIN SELECT RAISE(ABORT,'Consent history is append only'); END;
CREATE TRIGGER IF NOT EXISTS consent_immutable_delete BEFORE DELETE ON consent_events
    BEGIN SELECT RAISE(ABORT,'Consent history is append only'); END;
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL, account TEXT NOT NULL, actor TEXT NOT NULL,
    idempotency TEXT NOT NULL, request_hash TEXT NOT NULL, payload TEXT NOT NULL,
    status TEXT NOT NULL, due INTEGER NOT NULL, expires INTEGER NOT NULL, created INTEGER NOT NULL,
    updated INTEGER NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, outcome TEXT, provider_id TEXT,
    approval_hash TEXT, reviewer TEXT, approval_expires INTEGER,
    UNIQUE(workspace,actor,idempotency), UNIQUE(account,provider_id),
    FOREIGN KEY(workspace,account) REFERENCES accounts(workspace,id)
);
CREATE INDEX IF NOT EXISTS jobs_queue ON jobs(status,due);
CREATE TABLE IF NOT EXISTS settings (
    workspace TEXT PRIMARY KEY, stopped INTEGER NOT NULL DEFAULT 0, retention_days INTEGER NOT NULL DEFAULT 90
);
CREATE TABLE IF NOT EXISTS audit (
    seq INTEGER PRIMARY KEY, workspace TEXT NOT NULL, actor TEXT NOT NULL, account TEXT, event TEXT NOT NULL,
    target TEXT, trace TEXT, created INTEGER NOT NULL, previous TEXT NOT NULL, hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_workspace ON audit(workspace,seq);
CREATE TRIGGER IF NOT EXISTS audit_immutable_update BEFORE UPDATE ON audit
    BEGIN SELECT RAISE(ABORT,'Audit is append only'); END;
CREATE TRIGGER IF NOT EXISTS audit_immutable_delete BEFORE DELETE ON audit
    BEGIN SELECT RAISE(ABORT,'Audit is append only'); END;
CREATE TABLE IF NOT EXISTS python_migrations (version INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS python_sessions (
    token TEXT PRIMARY KEY, workspace TEXT NOT NULL, actor TEXT NOT NULL,
    fingerprint TEXT NOT NULL, expires INTEGER NOT NULL, last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS used_totp (actor TEXT NOT NULL, step INTEGER NOT NULL, PRIMARY KEY(actor,step));
CREATE TABLE IF NOT EXISTS login_limits (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS personal_activity (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL, account TEXT NOT NULL, phone TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('received','sent')), summary TEXT NOT NULL,
    created INTEGER NOT NULL, job TEXT,
    FOREIGN KEY(workspace,account) REFERENCES accounts(workspace,id)
);
CREATE INDEX IF NOT EXISTS activity_scope ON personal_activity(account,created DESC,id);
"""


class Store:
    def __init__(self, path: Path, key: bytes | None):
        self.path = path
        self.key = key

    def seal(self, purpose, value):
        body = value.encode()
        if self.key is None:
            return hashlib.sha256(body).hexdigest()
        return "h1:" + hmac.digest(self.key, purpose.encode() + b"\0" + body, "sha256").hex()

    @contextmanager
    def connect(self, *, write=False):
        connection = sqlite3.connect(self.path, timeout=5, isolation_level=None)
        connection.row_factory = sqlite3.Row
        try:
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA trusted_schema=OFF")
            connection.execute("PRAGMA secure_delete=ON")
            if write:
                connection.execute("BEGIN IMMEDIATE")
            yield connection
            if write:
                connection.commit()
        except BaseException:
            if write:
                connection.rollback()
            raise
        finally:
            connection.close()

    def prepare(self, demo):
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        for suffix in ("", "-wal", "-shm"):
            flags = os.O_RDWR | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
            try:
                fd = os.open(str(self.path) + suffix, flags | (0 if suffix else os.O_CREAT), 0o600)
            except FileNotFoundError:
                if suffix:
                    continue
                raise
            try:
                if not stat.S_ISREG(os.fstat(fd).st_mode):
                    raise ValueError("The database must use regular files.")
                # Windows database files inherit the permissions of their parent directory.
                if hasattr(os, "fchmod"):
                    os.fchmod(fd, 0o600)
            finally:
                os.close(fd)
        with self.connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.executescript(SCHEMA)
        with self.connect(write=True) as conn:
            self.verify(conn)
            mode = "demo" if demo else "live"
            conn.execute("INSERT OR IGNORE INTO installation VALUES (1,?)", (mode,))
            if conn.execute("SELECT mode FROM installation WHERE id=1").fetchone()[0] != mode:
                raise ValueError("Use separate databases for demo and live mode.")

    def audit(self, conn, workspace, actor, event, account=None, target=None):
        last = conn.execute("SELECT hash FROM audit WHERE workspace=? ORDER BY seq DESC LIMIT 1", (workspace,)).fetchone()
        previous = last["hash"] if last else ""
        fields = [workspace, actor, account, event, target, None, now_ms(), previous]
        conn.execute(
            "INSERT INTO audit(workspace,actor,account,event,target,trace,created,previous,hash) VALUES (?,?,?,?,?,?,?,?,?)",
            (*fields, self.seal("audit", compact(fields))),
        )

    def verify(self, conn, checkpoint=None):
        checkpoint = checkpoint or {}
        heads, found = {}, set()
        fields = ("workspace", "actor", "account", "event", "target", "trace", "created")
        for row in conn.execute("SELECT * FROM audit ORDER BY seq"):
            workspace = row["workspace"]
            previous = heads.get(workspace, "")
            body = compact([*(row[name] for name in fields), previous])
            is_keyed = row["hash"].startswith("h1:")
            expected = self.seal("audit", body) if is_keyed else hashlib.sha256(body.encode()).hexdigest()
            if row["previous"] != previous or not hmac.compare_digest(row["hash"], expected) or (previous.startswith("h1:") and not is_keyed):
                raise ValueError("Audit integrity verification failed.")
            if checkpoint.get(workspace) == expected:
                found.add(workspace)
            heads[workspace] = expected
        if set(checkpoint) - found:
            raise ValueError("Audit history does not contain the saved checkpoint.")
        return heads
