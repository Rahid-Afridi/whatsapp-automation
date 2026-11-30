import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import stat
from dataclasses import dataclass
from pathlib import Path
from threading import BoundedSemaphore
from urllib.parse import urlsplit

from fastapi import HTTPException

from .db import compact, now_ms

ROLES = {"owner", "admin", "operator", "reviewer", "auditor"}
ADMINS = {"owner", "admin"}
WRITERS = ADMINS | {"operator"}
REVIEWERS = ADMINS | {"reviewer"}
AUDITORS = ADMINS | {"auditor"}
DEMO_PASSWORD = "local-demo-password"
IDENTIFIER = r"[A-Za-z0-9_.-]{1,100}"
DIGEST = r"[a-f0-9]{32}:[a-f0-9]{128}"
HOUR = 3_600_000
DUMMY_HASH = "0" * 32 + ":" + "0" * 128


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    hashed = hashlib.scrypt(password.encode(), salt=salt.encode(), n=2**14, r=8, p=1, dklen=64)
    return salt + ":" + hashed.hex()


@dataclass(frozen=True)
class User:
    id: str
    workspace: str
    role: str
    hash: str
    totp: str | None = None
    accounts: tuple[str, ...] | None = None

    def scoped(self, account):
        return self.accounts is None or account in self.accounts

    @property
    def identity(self):
        return self.workspace + ":" + self.id


@dataclass(frozen=True)
class Config:
    demo: bool
    database: Path
    origin: str | None
    integrity_key: bytes | None
    users: dict[str, User]

    @property
    def cookie(self):
        return "wa_python_session" if self.demo else "__Host-wa_python_session"

    @classmethod
    def load(cls, env=None):
        env = os.environ if env is None else env
        mode = env.get("APP_MODE", "demo")
        if mode not in {"demo", "live"}:
            raise ValueError("APP_MODE must be demo or live.")
        demo = mode == "demo"
        if not demo:
            origin = env.get("APP_ORIGIN", "")
            parsed = urlsplit(origin)
            if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or origin != f"https://{parsed.netloc}":
                raise ValueError("APP_ORIGIN must be the exact HTTPS origin.")
            key = env.get("INTEGRITY_KEY", "")
            if not re.fullmatch("[a-f0-9]{64}", key):
                raise ValueError("INTEGRITY_KEY must be 32 random bytes encoded in lowercase hex.")
            with open(env.get("USERS_FILE", ""), encoding="utf-8") as file:
                info = os.fstat(file.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077:
                    raise ValueError("USERS_FILE must have private permissions (0600 or 0400).")
                rows = json.load(file)
            if not isinstance(rows, list) or not rows:
                raise ValueError("USERS_FILE must list workspace users.")
            users = {}
            for row in rows:
                if not isinstance(row, dict):
                    raise ValueError("Invalid workspace user.")
                accounts = row.get("accounts")
                if accounts is not None and (not isinstance(accounts, list) or
                    any(not isinstance(account, str) or not re.fullmatch(IDENTIFIER, account) for account in accounts)):
                    raise ValueError("Invalid account scope.")
                user = User(row.get("id"), row.get("workspace"), row.get("role"), row.get("hash"), row.get("totp"),
                            tuple(sorted(set(accounts))) if accounts is not None else None)
                if (not all(isinstance(field, str) for field in (user.id, user.workspace, user.role, user.hash, user.totp)) or
                    not re.fullmatch(IDENTIFIER, user.id) or not re.fullmatch(IDENTIFIER, user.workspace) or
                    user.id in {"system", "provider", "worker"} or user.role not in ROLES or
                    not re.fullmatch(DIGEST, user.hash) or not re.fullmatch(r"[A-Z2-7]{32,128}", user.totp) or
                    len(user.totp) % 8 not in {0, 2, 4, 5, 7} or user.identity in users):
                    raise ValueError("Invalid or duplicate workspace user. Live users require password hashes and TOTP secrets.")
                users[user.identity] = user
            return cls(False, Path(env.get("DATABASE_PATH", "data/live.sqlite")), origin, bytes.fromhex(key), users)
        demo_hash = password_hash(DEMO_PASSWORD)
        users = {f"demo:{role}": User(role, "demo", role, demo_hash) for role in ("owner", "operator", "reviewer")}
        return cls(True, Path(env.get("DATABASE_PATH", "data/demo.sqlite")), None, None, users)


def require_role(user, roles):
    if user.role not in roles:
        raise HTTPException(403, "Your role does not allow this action.")


def authenticate_totp(secret, code, current):
    if not re.fullmatch("[0-9]{6}", code):
        return None
    raw = base64.b32decode(secret + "=" * (-len(secret) % 8))
    step = current // 30_000
    for candidate in (step, step - 1, step + 1):
        tag = hmac.digest(raw, candidate.to_bytes(8, "big"), "sha1")
        offset = tag[-1] & 15
        expected = (int.from_bytes(tag[offset:offset + 4]) & 0x7fffffff) % 1_000_000
        if hmac.compare_digest(f"{expected:06}", code):
            return candidate
    return None


class Identity:
    def __init__(self, config, store):
        self.config = config
        self.store = store
        self.signins = BoundedSemaphore(4)

    def fingerprint(self, user):
        return self.store.seal("session-identity", compact([user.identity, user.role, user.accounts,
            "demo" if self.config.demo else user.hash, user.totp]))

    def token_hash(self, token):
        return self.store.seal("session-token", token)

    def current(self, request, conn=None):
        token = request.cookies.get(self.config.cookie, "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
            return None
        if conn is None:
            with self.store.connect() as db:
                return self.current(request, db)
        current = now_ms()
        key = self.token_hash(token)
        row = conn.execute(
            "SELECT * FROM python_sessions WHERE token=? AND expires>? AND last_seen>?",
            (key, current, current - (8 * HOUR if self.config.demo else HOUR // 2)),
        ).fetchone()
        if row is None:
            return None
        user = self.config.users.get(row["workspace"] + ":" + row["actor"])
        if user is None or not hmac.compare_digest(row["fingerprint"], self.fingerprint(user)):
            return None
        if row["last_seen"] < current - 60_000:
            conn.execute("UPDATE python_sessions SET last_seen=? WHERE token=?", (current, key))
        return user

    def login(self, workspace, username, password, code, ip, previous=""):
        if not (re.fullmatch(IDENTIFIER, username) and re.fullmatch(IDENTIFIER, workspace) and 0 < len(password) <= 256):
            raise HTTPException(400, "Enter a workspace, username and password.")
        identity = workspace + ":" + username
        now = now_ms()
        with self.store.connect(write=True) as conn:
            for value, limit in ((f"user:{identity}", 8), ("ip:" + ip, 100)):
                bucket = self.store.seal("login-limit", value)
                row = conn.execute("SELECT count,until FROM login_limits WHERE bucket=?", (bucket,)).fetchone()
                count = row["count"] if row and row["until"] > now else 0
                if count >= limit:
                    raise HTTPException(429, "Too many sign-in attempts. Try again later.")
                until = row["until"] if count else now + 900_000
                conn.execute("INSERT OR REPLACE INTO login_limits VALUES(?,?,?)", (bucket, count + 1, until))
        user = self.config.users.get(identity)
        saved = user.hash if user else DUMMY_HASH
        if not self.signins.acquire(blocking=False):
            raise HTTPException(429, "Too many concurrent sign-ins. Try again shortly.")
        try:
            valid = hmac.compare_digest(password_hash(password, saved.split(":")[0]), saved)
        finally:
            self.signins.release()
        step = authenticate_totp(user.totp, code, now) if user and user.totp else None
        if not valid or user is None or (not self.config.demo and step is None):
            raise HTTPException(401, "Check your credentials and authenticator code.")
        token = secrets.token_urlsafe(32)
        with self.store.connect(write=True) as conn:
            if step is not None and not conn.execute("INSERT OR IGNORE INTO used_totp VALUES(?,?)", (identity, step)).rowcount:
                raise HTTPException(401, "Use a fresh authenticator code.")
            if previous:
                conn.execute("DELETE FROM python_sessions WHERE token=?", (self.token_hash(previous),))
            conn.execute("DELETE FROM login_limits WHERE bucket=?", (self.store.seal("login-limit", f"user:{identity}"),))
            conn.execute("INSERT INTO python_sessions VALUES(?,?,?,?,?,?)",
                         (self.token_hash(token), workspace, username, self.fingerprint(user), now + 8 * HOUR, now))
            self.store.audit(conn, workspace, username, "session.signed_in")
        return token
