import hmac
import json
import re
from urllib.parse import quote
from uuid import uuid4

from fastapi import HTTPException

from .auth import ADMINS, HOUR, REVIEWERS, WRITERS, require_role
from .capabilities import OPERATIONS, PHONE_PATTERN
from .db import compact, now_ms

DAY = 24 * HOUR
ACTIVE = {"queued", "awaiting_approval", "manual_ready"}
WHATSAPP_WEB = "https://web.whatsapp.com/"


class Workspace:
    def __init__(self, config, store):
        self.config = config
        self.store = store

    def prepare(self):
        self.store.prepare(self.config.demo)
        with self.store.connect(write=True) as db:
            for workspace in {user.workspace for user in self.config.users.values()}:
                db.execute("INSERT OR IGNORE INTO settings(workspace) VALUES(?)", (workspace,))
            if db.execute("INSERT OR IGNORE INTO python_migrations VALUES(1)").rowcount:
                records = db.execute("""SELECT jobs.* FROM jobs JOIN accounts ON jobs.account=accounts.id
                    WHERE accounts.mode!='meta' AND jobs.status IN ('queued','manual_ready')
                    AND json_extract(jobs.payload,'$.action.kind')='manual'""").fetchall()
                for job in records:
                    self.transition(db, job, "needs_review", "Submit for fresh review after the Python upgrade", "system")
            if self.config.demo:
                db.execute("INSERT OR IGNORE INTO accounts(id,workspace,name,mode) VALUES('demo-business','demo','Northstar demo','simulator')")
                for phone, name in (("15550102030", "Aisha Malik"), ("15550102031", "Daniel Reed")):
                    db.execute("""INSERT OR IGNORE INTO contacts(workspace,account,phone,name,consent,source,updated)
                        VALUES('demo','demo-business',?,?,'opted_in','Synthetic example',?)""", (phone, name, now_ms()))

    def accounts(self, db, user):
        return [dict(row) for row in db.execute(
            "SELECT id,name,mode,paused FROM accounts WHERE workspace=? ORDER BY mode='meta',name,id",
            (user.workspace,)) if user.scoped(row["id"])]

    def account(self, db, user, account):
        result = db.execute("SELECT * FROM accounts WHERE workspace=? AND id=?", (user.workspace, account)).fetchone()
        if result is None or not user.scoped(account):
            raise HTTPException(404, "Account not found.")
        return result

    def add_account(self, db, user, name):
        require_role(user, ADMINS)
        if user.accounts is not None:
            raise HTTPException(403, "Workspace-wide access is required.")
        account = str(uuid4())
        db.execute("INSERT INTO accounts(id,workspace,name,mode) VALUES(?,?,?,'manual')", (account, user.workspace, name))
        self.store.audit(db, user.workspace, user.id, "account.created", account)
        return account

    def ensure_enabled(self, db, account):
        if account["mode"] == "meta":
            raise HTTPException(409, "This legacy account holds archived records. Select a personal account.")
        stopped = db.execute("SELECT stopped FROM settings WHERE workspace=?", (account["workspace"],)).fetchone()
        if stopped is None or stopped[0] or account["paused"]:
            raise HTTPException(409, "This account or workspace is paused.")

    @staticmethod
    def contact(db, account, phone):
        return db.execute("SELECT * FROM contacts WHERE account=? AND phone=?", (account, phone)).fetchone()

    def save_contact(self, db, user, account, item):
        require_role(user, WRITERS)
        if account["mode"] == "meta":
            raise HTTPException(409, "Legacy accounts are read-only.")
        current = now_ms()
        db.execute("""INSERT INTO contacts(workspace,account,phone,name,label,updated) VALUES(?,?,?,?,?,?)
            ON CONFLICT(account,phone) DO UPDATE SET name=excluded.name,label=excluded.label,updated=excluded.updated""",
            (user.workspace, account["id"], item.phone, item.name, item.label, current))
        event = "contact.saved"
        if item.consent:
            db.execute("UPDATE contacts SET consent=?,source=? WHERE account=? AND phone=?",
                       (item.consent, item.source, account["id"], item.phone))
            db.execute("""INSERT INTO consent_events(account,phone,actor,consent,source,effective_at,recorded)
                VALUES(?,?,?,?,?,?,?)""", (account["id"], item.phone, user.id, item.consent, item.source, current, current))
            event = f"contact.{item.consent}"
        self.store.audit(db, user.workspace, user.id, event, account["id"], self.store.seal("contact", item.phone))

    def eligible(self, db, account, action):
        self.ensure_enabled(db, account)
        operation = OPERATIONS.get(action.get("operation"))
        if action.get("kind") != "manual" or operation is None:
            raise HTTPException(409, "This job has no personal WhatsApp route.")
        phone = action.get("phone")
        if phone and (not operation.direct_chat or not isinstance(phone, str) or not re.fullmatch(PHONE_PATTERN, phone)):
            raise HTTPException(409, "The handoff has an invalid phone number.")
        if operation.requires_consent:
            contact = self.contact(db, account["id"], phone)
            if contact is None or contact["consent"] != "opted_in":
                raise HTTPException(409, "Record active recipient consent for this account before proceeding.")

    @staticmethod
    def payload(job):
        return json.loads(job["payload"])

    def get_job(self, db, user, job_id):
        job = db.execute("SELECT * FROM jobs WHERE id=? AND workspace=?", (job_id, user.workspace)).fetchone()
        if job is None or not user.scoped(job["account"]):
            raise HTTPException(404, "Job not found.")
        return job

    def submit(self, db, user, account, draft, key):
        require_role(user, WRITERS)
        if not key or len(key) > 100:
            raise HTTPException(400, "Provide an idempotency key up to 100 characters.")
        op = OPERATIONS[draft.operation]
        action = {"kind": "manual", "operation": draft.operation, "target": draft.target, "text": draft.text, "guidance": op.guidance}
        if draft.phone:
            action["phone"] = draft.phone
        payload = compact({"action": action, "timezone": draft.timezone})
        requested = int(draft.due.timestamp() * 1000) if draft.due else None
        request_hash = self.store.seal("submission", compact([account["id"], payload, requested]))
        existing = db.execute("SELECT * FROM jobs WHERE workspace=? AND actor=? AND idempotency=?",
                              (user.workspace, user.id, key)).fetchone()
        if existing:
            if not hmac.compare_digest(existing["request_hash"], request_hash):
                raise HTTPException(409, "That submission key already belongs to a different action.")
            return existing["id"]
        self.eligible(db, account, action)
        current = now_ms()
        due = requested if requested is not None else current
        if due < current - 60_000 or due > current + 29 * DAY:
            raise HTTPException(400, "Schedule an action within the next 29 days.")
        job = str(uuid4())
        db.execute("""INSERT INTO jobs(id,workspace,account,actor,idempotency,request_hash,payload,status,due,expires,created,updated)
            VALUES (?,?,?,?,?,?,?,'awaiting_approval',?,?,?,?)""",
            (job, user.workspace, account["id"], user.id, key, request_hash, payload, due, max(due, current) + HOUR, current, current))
        self.store.audit(db, user.workspace, user.id, "job.submitted", account["id"], job)
        return job

    def transition(self, db, job, status, outcome, actor):
        db.execute("UPDATE jobs SET status=?,outcome=?,updated=? WHERE id=?", (status, outcome, now_ms(), job["id"]))
        self.store.audit(db, job["workspace"], actor, f"job.{status}", job["account"], job["id"])

    def approval(self, job, reviewer, expires):
        fields = ("id", "workspace", "account", "actor", "payload", "due", "expires")
        return self.store.seal("personal-python-approval",
                               compact(["v1", *(job[field] for field in fields), reviewer, expires]))

    def review(self, db, user, job, decision):
        require_role(user, REVIEWERS)
        if user.id == job["actor"]:
            raise HTTPException(403, "A different user must review this action.")
        if job["status"] != "awaiting_approval" or job["expires"] <= now_ms():
            raise HTTPException(409, "This action is no longer open for review.")
        action = self.payload(job).get("action", {})
        if action.get("kind") != "manual":
            raise HTTPException(409, "This legacy action has no personal WhatsApp route.")
        if decision == "approve":
            account = self.account(db, user, job["account"])
            self.eligible(db, account, action)
            expires = min(job["expires"], now_ms() + 7 * DAY)
            if expires <= job["due"]:
                raise HTTPException(409, "Approve within seven days of the scheduled time.")
            db.execute("UPDATE jobs SET reviewer=?,approval_expires=?,approval_hash=? WHERE id=?",
                       (user.id, expires, self.approval(job, user.id, expires), job["id"]))
            self.transition(db, job, "queued", "Approved and scheduled", user.id)
        else:
            db.execute("UPDATE jobs SET reviewer=? WHERE id=?", (user.id, job["id"]))
            self.transition(db, job, "rejected", "Revision requested" if decision == "revise" else "Rejected", user.id)

    def check_approval(self, db, account, job):
        action = self.payload(job).get("action", {})
        if (job["expires"] <= now_ms() or (job["approval_expires"] or 0) <= now_ms() or
                not hmac.compare_digest(job["approval_hash"] or "", self.approval(job, job["reviewer"], job["approval_expires"]))):
            raise HTTPException(409, "This action needs a current, unchanged approval.")
        for field, roles in (("actor", WRITERS), ("reviewer", REVIEWERS)):
            actor = self.config.users.get(f'{job["workspace"]}:{job[field]}')
            if actor is None or actor.role not in roles or not actor.scoped(job["account"]):
                raise HTTPException(409, "The requester or reviewer no longer has access to this action.")
        self.eligible(db, account, action)
        return action

    def ready(self, db, job):
        if job["status"] not in {"queued", "manual_ready"} or job["due"] > now_ms():
            raise HTTPException(409, "The handoff is not ready.")
        account = db.execute("SELECT * FROM accounts WHERE workspace=? AND id=?", (job["workspace"], job["account"])).fetchone()
        return self.check_approval(db, account, job)

    @staticmethod
    def authorize_requester(user, job):
        require_role(user, WRITERS)
        if user.id != job["actor"] and user.role not in ADMINS:
            raise HTTPException(403, "Only the requester or a workspace administrator can handle this action.")

    def launch(self, db, user, job, prefill=False):
        self.authorize_requester(user, job)
        action = self.ready(db, job)
        if prefill and (action["operation"] != "personal_message" or not action.get("phone")):
            raise HTTPException(400, "Only personal text drafts support prefilling.")
        if job["status"] == "queued":
            self.transition(db, job, "manual_ready", "Ready for operator", "worker")
        if self.config.demo:
            return None
        self.store.audit(db, user.workspace, user.id, "job.handoff_opened", job["account"], job["id"])
        if not action.get("phone"):
            return WHATSAPP_WEB
        url = "https://wa.me/" + action["phone"]
        return url + "?text=" + quote(action["text"], safe="") if prefill else url

    def complete(self, db, user, job, evidence):
        self.authorize_requester(user, job)
        action = self.ready(db, job)
        self.transition(db, job, "succeeded", "Operator evidence: " + evidence, user.id)
        if action["operation"] == "personal_message":
            self.activity(db, user, job["account"], action["phone"], "sent", action["text"], job["id"])

    def cancel(self, db, user, job):
        self.authorize_requester(user, job)
        if job["status"] not in ACTIVE:
            raise HTTPException(409, "The action can no longer be cancelled.")
        if self.payload(job).get("action", {}).get("kind") != "manual":
            raise HTTPException(409, "This is a read-only legacy job.")
        self.transition(db, job, "cancelled", "Cancelled by operator", user.id)

    def activity(self, db, user, account, phone, direction, summary, job=None):
        item = str(uuid4())
        db.execute("INSERT INTO personal_activity VALUES(?,?,?,?,?,?,?,?)",
                   (item, user.workspace, account, phone, direction, summary, now_ms(), job))
        self.store.audit(db, user.workspace, user.id, f"activity.{direction}", account, item)
        return item

    def tick(self, maintenance=False):
        current = now_ms()
        with self.store.connect(write=True) as db:
            db.execute("DELETE FROM python_sessions WHERE expires<=?", (current,))
            if maintenance:
                db.execute("DELETE FROM login_limits WHERE until<=?", (current,))
                db.execute("DELETE FROM used_totp WHERE step<?", (current // 30_000 - 3,))
                for setting in db.execute("SELECT * FROM settings"):
                    cutoff = current - setting["retention_days"] * DAY
                    db.execute("DELETE FROM personal_activity WHERE workspace=? AND created<?", (setting["workspace"], cutoff))
                    db.execute("""UPDATE jobs SET payload='{}', outcome=CASE
                        WHEN outcome LIKE 'Operator evidence:%' THEN 'Operator evidence expired' ELSE outcome END
                        WHERE workspace=? AND created<? AND status IN ('succeeded','cancelled','rejected','failed','needs_review')
                        AND json_extract(payload,'$.action.kind')='manual'""", (setting["workspace"], cutoff))
            for job in db.execute("""SELECT jobs.* FROM jobs JOIN accounts ON accounts.id=jobs.account
                JOIN settings ON settings.workspace=jobs.workspace
                WHERE jobs.status IN ('awaiting_approval','queued','manual_ready') AND accounts.mode!='meta'
                AND json_extract(jobs.payload,'$.action.kind')='manual' AND (
                    expires<=? OR (jobs.status='queued' AND due<=? AND accounts.paused=0 AND settings.stopped=0))
                ORDER BY expires LIMIT 100""", (current, current)).fetchall():
                if job["expires"] <= current:
                    self.transition(db, job, "failed", "Action expired", "worker")
                else:
                    try:
                        self.ready(db, job)
                    except HTTPException as error:
                        self.transition(db, job, "failed", error.detail, "worker")
                    else:
                        self.transition(db, job, "manual_ready", "Ready for operator", "worker")
