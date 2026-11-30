import asyncio
import csv
import io
import logging
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import FastAPI, Form, Header, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from .auth import ADMINS, AUDITORS, DEMO_PASSWORD, REVIEWERS, WRITERS, Config, Identity, require_role
from .capabilities import OPERATIONS, PHONE_PATTERN
from .db import Store, now_ms
from .models import AccountInput, ActivityInput, CompletionInput, ContactInput, Draft, ReviewInput
from .workspace import ACTIVE, Workspace

ROOT = Path(__file__).parent
LOGGER = logging.getLogger(__name__)
TEMPLATES = Jinja2Templates(directory=ROOT / "templates")
TEMPLATES.env.filters["timestamp"] = lambda value: datetime.fromtimestamp(value / 1000, UTC).strftime("%d %b %Y, %H:%M UTC") if value else "—"
STATUS = {
    "awaiting_approval": "Awaiting review", "queued": "Scheduled", "manual_ready": "Ready for WhatsApp",
    "succeeded": "Completed", "failed": "Expired or blocked", "cancelled": "Cancelled", "rejected": "Rejected",
    "legacy": "Archived", "needs_review": "Needs fresh review",
}


def parse(model, **values):
    try:
        return model.model_validate(values)
    except ValidationError as error:
        details = " ".join(item["msg"].removeprefix("Value error, ") for item in error.errors(include_input=False))
        raise HTTPException(422, details) from error


def local_date(value, timezone):
    if not value:
        return None
    try:
        naive = datetime.strptime(value, "%Y-%m-%dT%H:%M")
        zone = ZoneInfo(timezone)
        first, second = (naive.replace(tzinfo=zone, fold=fold) for fold in (0, 1))
        if first.utcoffset() == second.utcoffset():
            return first
    except (ValueError, ZoneInfoNotFoundError):
        pass
    raise HTTPException(422, "Enter a valid, unambiguous local time and IANA time zone.")


class RequestBoundary:
    def __init__(self, app, config):
        self.app = app
        self.config = config

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        request = Request(scope)
        headers = [
            (b"cache-control", b"no-store"), (b"x-content-type-options", b"nosniff"), (b"referrer-policy", b"same-origin"),
            (b"permissions-policy", b"camera=(), microphone=(), geolocation=(), payment=()"),
            (b"cross-origin-opener-policy", b"same-origin"), (b"cross-origin-resource-policy", b"same-origin"),
            (b"content-security-policy", b"default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://wa.me https://api.whatsapp.com https://web.whatsapp.com https://www.whatsapp.com"),
        ]
        if not self.config.demo:
            headers.append((b"strict-transport-security", b"max-age=31536000"))

        async def protected_send(message):
            if message["type"] == "http.response.start":
                message["headers"] = [*message.get("headers", []), *headers]
            await send(message)

        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            origin = request.headers.get("origin")
            if (request.headers.get("sec-fetch-site") in {"cross-site", "same-site"} or
                    (not self.config.demo and origin != self.config.origin)):
                await JSONResponse({"detail": "Cross-origin request denied."}, 403)(scope, receive, protected_send)
                return
            body = bytearray()
            try:
                async with asyncio.timeout(10):
                    while True:
                        message = await receive()
                        if message["type"] != "http.request":
                            return
                        body.extend(message.get("body", b""))
                        if len(body) > 65536:
                            await JSONResponse({"detail": "Request is too large."}, 413)(scope, receive, protected_send)
                            return
                        if not message.get("more_body"):
                            break
            except TimeoutError:
                await JSONResponse({"detail": "Request body timed out."}, 408)(scope, receive, protected_send)
                return
            buffered = [bytes(body)]

            async def receive_once():
                if buffered:
                    return {"type": "http.request", "body": buffered.pop(), "more_body": False}
                return await receive()

            await self.app(scope, receive_once, protected_send)
        else:
            await self.app(scope, receive, protected_send)


def create_app(config=None):
    config = config or Config.load()
    store = Store(config.database, config.integrity_key)
    identity = Identity(config, store)
    workspace = Workspace(config, store)

    async def worker():
        elapsed = 0
        while True:
            try:
                await run_in_threadpool(workspace.tick, elapsed % 3600 == 0)
            except Exception:
                LOGGER.exception("Workspace maintenance failed")
            await asyncio.sleep(1)
            elapsed += 1

    @asynccontextmanager
    async def lifespan(app):
        await run_in_threadpool(workspace.prepare)
        task = asyncio.create_task(worker())
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task

    app = FastAPI(title="WhatsApp Personal Workspace", version="0.3.0", lifespan=lifespan, docs_url=None, redoc_url=None,
                  openapi_url="/openapi.json")
    app.state.workspace = workspace
    app.add_middleware(RequestBoundary, config=config)
    app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")

    def actor(request, db):
        user = identity.current(request, db)
        if not user:
            raise HTTPException(401, "Sign in to continue.")
        return user

    def render(request, template, context=None, **options):
        return TEMPLATES.TemplateResponse(request, template + ".html",
            {"demo": config.demo, "ops": OPERATIONS, "statuses": STATUS, **(context or {})}, **options)

    def page(request, template, db, user, account=None, **context):
        accounts = workspace.accounts(db, user)
        if account is None and accounts:
            account = accounts[0]["id"]
        settings = db.execute("SELECT stopped,retention_days FROM settings WHERE workspace=?", (user.workspace,)).fetchone()
        access = {"admin": user.role in ADMINS, "write": user.role in WRITERS,
                  "review": user.role in REVIEWERS, "audit": user.role in AUDITORS}
        return render(request, template, dict(user=user, accounts=accounts, account=account,
            current_account=next((row for row in accounts if row["id"] == account), None), settings=settings, access=access, **context))

    def redirect(path):
        return RedirectResponse(path, status_code=303)

    def displayed(job, user):
        result = {key: job[key] for key in ("id", "account", "actor", "reviewer", "status", "due", "expires", "created", "outcome")}
        payload = workspace.payload(job)
        action = payload.get("action")
        legacy = bool(action and action.get("kind") != "manual")
        result["legacy"] = legacy
        if legacy and job["status"] in ACTIVE | {"running", "rate_limited", "verifying", "uncertain"}:
            result["status"] = "legacy"
        result["timezone"] = payload.get("timezone")
        if user.role == "auditor":
            if (result["outcome"] or "").startswith("Operator evidence: "):
                result["outcome"] = "Operator evidence recorded"
        else:
            result["action"] = action
        return result

    @app.exception_handler(HTTPException)
    async def handle_error(request, error):
        if request.url.path.startswith("/api/") or request.url.path == "/healthz":
            return JSONResponse({"detail": error.detail}, status_code=error.status_code, headers=error.headers)
        if error.status_code == 401 and request.url.path != "/login":
            return redirect("/login")
        return render(request, "error", {"message": error.detail, "status": error.status_code}, status_code=error.status_code)

    @app.get("/healthz")
    def health():
        with store.connect() as db:
            db.execute("SELECT id FROM installation WHERE id=1").fetchone()
        return {"status": "ok"}

    @app.get("/login", response_class=HTMLResponse)
    def login_page(request: Request):
        return render(request, "login", {"password": DEMO_PASSWORD if config.demo else ""})

    @app.post("/login")
    def login(request: Request, workspace_id: str = Form(alias="workspace"), username: str = Form(),
              password: str = Form(), code: str = Form(default="")):
        try:
            token = identity.login(workspace_id, username, password, code,
                                   request.client.host if request.client else "local", request.cookies.get(config.cookie, ""))
        except HTTPException as error:
            return render(request, "login", {"error": error.detail, "password": ""}, status_code=error.status_code)
        result = redirect("/")
        result.set_cookie(config.cookie, token, max_age=28800, httponly=True, secure=not config.demo, samesite="strict")
        return result

    @app.post("/logout")
    def logout(request: Request):
        with store.connect(write=True) as db:
            user = actor(request, db)
            db.execute("DELETE FROM python_sessions WHERE token=?", (identity.token_hash(request.cookies[config.cookie]),))
            store.audit(db, user.workspace, user.id, "session.signed_out")
        result = redirect("/login")
        result.delete_cookie(config.cookie, secure=not config.demo, httponly=True, samesite="strict")
        return result

    @app.get("/", response_class=HTMLResponse)
    def dashboard(request: Request, account: str = ""):
        with store.connect() as db:
            user = actor(request, db)
            accounts = workspace.accounts(db, user)
            selected = account or (accounts[0]["id"] if accounts else None)
            if selected:
                workspace.account(db, user, selected)
            jobs = [displayed(job, user) for job in db.execute("SELECT * FROM jobs WHERE account=? ORDER BY created DESC LIMIT 8", (selected,))]
            counts = dict(db.execute("""SELECT status,COUNT(*) FROM jobs WHERE account=?
                AND json_extract(payload,'$.action.kind')='manual' GROUP BY status""", (selected,)).fetchall())
            return page(request, "dashboard", db, user, selected, jobs=jobs, counts=counts)

    @app.get("/accounts", response_class=HTMLResponse)
    def accounts_page(request: Request):
        with store.connect() as db:
            user = actor(request, db)
            require_role(user, ADMINS)
            return page(request, "accounts", db, user, people=[person.id for person in config.users.values() if person.workspace == user.workspace])

    @app.post("/accounts")
    def account_form(request: Request, name: str = Form()):
        value = parse(AccountInput, name=name)
        with store.connect(write=True) as db:
            user = actor(request, db)
            account = workspace.add_account(db, user, value.name)
        return redirect(f"/?account={account}")

    @app.post("/accounts/{account}/pause")
    def pause_account(request: Request, account: str, paused: bool = Form()):
        with store.connect(write=True) as db:
            user = actor(request, db)
            require_role(user, ADMINS)
            row = workspace.account(db, user, account)
            if row["mode"] == "meta":
                raise HTTPException(409, "Legacy accounts are read-only.")
            db.execute("UPDATE accounts SET paused=? WHERE id=?", (paused, account))
            store.audit(db, user.workspace, user.id, "account.paused" if paused else "account.resumed", account)
        return redirect("/accounts")

    @app.post("/settings")
    def save_settings(request: Request, stopped: bool = Form(), retention_days: int = Form(ge=30, le=365)):
        with store.connect(write=True) as db:
            user = actor(request, db)
            require_role(user, ADMINS)
            if user.accounts is not None:
                raise HTTPException(403, "Workspace-wide access is required.")
            before = db.execute("SELECT * FROM settings WHERE workspace=?", (user.workspace,)).fetchone()
            db.execute("UPDATE settings SET stopped=?,retention_days=? WHERE workspace=?", (stopped, retention_days, user.workspace))
            if bool(before["stopped"]) != stopped:
                store.audit(db, user.workspace, user.id, "dispatch.stopped" if stopped else "dispatch.resumed")
            if before["retention_days"] != retention_days:
                store.audit(db, user.workspace, user.id, "retention.changed", target=str(retention_days))
        return redirect("/accounts")

    @app.post("/sessions/{username}/revoke")
    def revoke_session(request: Request, username: str):
        with store.connect(write=True) as db:
            user = actor(request, db)
            require_role(user, ADMINS)
            if user.accounts is not None:
                raise HTTPException(403, "Workspace-wide access is required.")
            if f"{user.workspace}:{username}" not in config.users:
                raise HTTPException(404, "Workspace user not found.")
            db.execute("DELETE FROM python_sessions WHERE workspace=? AND actor=?", (user.workspace, username))
            store.audit(db, user.workspace, user.id, "session.revoked", target=username)
        return redirect("/accounts")

    @app.get("/accounts/{account}/contacts", response_class=HTMLResponse)
    def contacts(request: Request, account: str, q: str = "", phone: str = ""):
        with store.connect() as db:
            user = actor(request, db)
            require_role(user, WRITERS)
            workspace.account(db, user, account)
            needle = "%" + q[:100].replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"
            rows = db.execute("""SELECT * FROM contacts WHERE account=? AND
                (phone LIKE ? ESCAPE '!' OR name LIKE ? ESCAPE '!' OR label LIKE ? ESCAPE '!')
                ORDER BY updated DESC,phone LIMIT 100""", (account, needle, needle, needle)).fetchall()
            chosen = workspace.contact(db, account, phone) if phone else None
            history = db.execute("""SELECT * FROM consent_events WHERE account=? AND phone=?
                ORDER BY seq DESC LIMIT 30""", (account, phone)).fetchall() if chosen else []
            return page(request, "contacts", db, user, account, contacts=rows, chosen=chosen, history=history, q=q)

    @app.post("/accounts/{account}/contacts")
    def contact_form(request: Request, account: str, phone: str = Form(), name: str = Form(""), label: str = Form(""),
                     consent: str = Form(""), source: str = Form("")):
        value = parse(ContactInput, phone=phone, name=name, label=label, consent=consent, source=source)
        with store.connect(write=True) as db:
            user = actor(request, db)
            workspace.save_contact(db, user, workspace.account(db, user, account), value)
        return redirect(f"/accounts/{account}/contacts?phone={value.phone}")

    @app.get("/accounts/{account}/activity", response_class=HTMLResponse)
    def activity_page(request: Request, account: str):
        with store.connect() as db:
            user = actor(request, db)
            require_role(user, WRITERS)
            row = workspace.account(db, user, account)
            activity = db.execute("SELECT * FROM personal_activity WHERE account=? ORDER BY created DESC,id LIMIT 100", (account,)).fetchall()
            if row["mode"] == "meta" and db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='messages'").fetchone():
                activity = db.execute("""SELECT phone,direction,body AS summary,created FROM messages
                    WHERE account=? ORDER BY created DESC,id LIMIT 100""", (account,)).fetchall()
            return page(request, "activity", db, user, account, activity=activity)

    @app.post("/accounts/{account}/activity")
    def activity_form(request: Request, account: str, phone: str = Form(), summary: str = Form(), direction: str = Form("received")):
        value = parse(ActivityInput, phone=phone, summary=summary, direction=direction)
        with store.connect(write=True) as db:
            user = actor(request, db)
            require_role(user, WRITERS)
            if workspace.account(db, user, account)["mode"] == "meta":
                raise HTTPException(409, "Legacy accounts are read-only.")
            workspace.activity(db, user, account, value.phone, value.direction, value.summary)
        return redirect(f"/accounts/{account}/activity")

    @app.get("/accounts/{account}/drafts/new", response_class=HTMLResponse)
    def draft_form(request: Request, account: str, operation: str = "personal_message", phone: str = "", target: str = ""):
        with store.connect() as db:
            user = actor(request, db)
            require_role(user, WRITERS)
            workspace.ensure_enabled(db, workspace.account(db, user, account))
            if operation not in OPERATIONS:
                raise HTTPException(404, "Action not found.")
            return page(request, "draft", db, user, account, operation=operation, phone=phone, target=target, key=str(uuid4()))

    @app.post("/accounts/{account}/jobs")
    def submit_form(request: Request, account: str, operation: str = Form(), target: str = Form(), text: str = Form(),
                    key: str = Form(), phone: str = Form(""), due: str = Form(""), timezone: str = Form("UTC")):
        with store.connect(write=True) as db:
            user = actor(request, db)
            selected = workspace.account(db, user, account)
            try:
                draft = parse(Draft, operation=operation, target=target, phone=phone, text=text,
                              due=local_date(due, timezone), timezone=timezone)
                job = workspace.submit(db, user, selected, draft, key)
            except HTTPException as error:
                if operation not in OPERATIONS:
                    raise
                return page(request, "draft", db, user, account, operation=operation, phone=phone,
                            target=target, text=text, due=due, timezone=timezone, key=key, error=error.detail)
        return redirect(f"/jobs/{job}")

    @app.get("/accounts/{account}/jobs", response_class=HTMLResponse)
    def jobs_page(request: Request, account: str, review: bool = False, offset: int = 0):
        with store.connect() as db:
            user = actor(request, db)
            workspace.account(db, user, account)
            if review:
                require_role(user, REVIEWERS)
            rows = db.execute("""SELECT * FROM jobs WHERE account=? AND (?=0 OR
                (status='awaiting_approval' AND json_extract(payload,'$.action.kind')='manual'))
                ORDER BY created DESC,id LIMIT 50 OFFSET ?""", (account, review, max(0, min(offset, 100000)))).fetchall()
            return page(request, "jobs", db, user, account, jobs=[displayed(row, user) for row in rows], review=review, offset=max(0, offset))

    @app.get("/jobs/{job_id}", response_class=HTMLResponse)
    def job_page(request: Request, job_id: str):
        with store.connect() as db:
            user = actor(request, db)
            job = workspace.get_job(db, user, job_id)
            display = displayed(job, user)
            account = workspace.account(db, user, job["account"])
            allowed = not display["legacy"] and account["mode"] != "meta" and bool(workspace.payload(job).get("action"))
            handle = allowed and user.role in WRITERS and (user.id == job["actor"] or user.role in ADMINS)
            ready = False
            if handle:
                try:
                    workspace.ready(db, job)
                    ready = True
                except HTTPException:
                    pass
            return page(request, "job", db, user, job["account"], job=display, can_handle=handle, ready=ready,
                        can_review=allowed and user.role in REVIEWERS and user.id != job["actor"] and job["status"] == "awaiting_approval",
                        opened=request.query_params.get("opened") == "demo")

    @app.post("/jobs/{job_id}/review")
    def review_form(request: Request, job_id: str, decision: str = Form()):
        selected = parse(ReviewInput, decision=decision)
        with store.connect(write=True) as db:
            user = actor(request, db)
            workspace.review(db, user, workspace.get_job(db, user, job_id), selected.decision)
        return redirect(f"/jobs/{job_id}")

    @app.post("/jobs/{job_id}/open")
    def open_handoff(request: Request, job_id: str, prefill: bool = Form(False)):
        with store.connect(write=True) as db:
            user = actor(request, db)
            location = workspace.launch(db, user, workspace.get_job(db, user, job_id), prefill)
        return redirect(location or f"/jobs/{job_id}?opened=demo")

    @app.post("/jobs/{job_id}/complete")
    def complete_form(request: Request, job_id: str, evidence: str = Form()):
        selected = parse(CompletionInput, evidence=evidence)
        with store.connect(write=True) as db:
            user = actor(request, db)
            workspace.complete(db, user, workspace.get_job(db, user, job_id), selected.evidence)
        return redirect(f"/jobs/{job_id}")

    @app.post("/jobs/{job_id}/cancel")
    def cancel_form(request: Request, job_id: str):
        with store.connect(write=True) as db:
            user = actor(request, db)
            workspace.cancel(db, user, workspace.get_job(db, user, job_id))
        return redirect(f"/jobs/{job_id}")

    @app.get("/audit", response_class=HTMLResponse)
    @app.get("/audit.csv")
    def audit_page(request: Request, before: int = 2**63 - 1):
        with store.connect() as db:
            user = actor(request, db)
            require_role(user, AUDITORS)
            fields = ("seq", "created", "actor", "account", "event", "target", "hash")
            arguments = [user.workspace, min(before, 2**63 - 1)]
            scope = ""
            if user.accounts is not None:
                scope = " AND account IN (" + ",".join("?" for _ in user.accounts) + ")" if user.accounts else " AND 0"
                arguments.extend(user.accounts)
            rows = db.execute("SELECT * FROM audit WHERE workspace=? AND seq<?" + scope + " ORDER BY seq DESC LIMIT 100", arguments).fetchall()
            if request.url.path == "/audit.csv":
                output = io.StringIO()
                csv_writer = csv.writer(output)
                csv_writer.writerow(fields)
                for row in rows:
                    values = [str(row[key]) if row[key] is not None else "" for key in fields]
                    csv_writer.writerow(["'" + value if value.startswith(("=", "+", "-", "@", "\t", "\n", "\r")) else value for value in values])
                return Response(output.getvalue(), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="audit.csv"'})
            return page(request, "audit", db, user, rows=rows)

    @app.get("/api/accounts")
    def api_accounts(request: Request):
        with store.connect() as db:
            return workspace.accounts(db, actor(request, db))

    @app.post("/api/accounts/{account}/jobs", status_code=201)
    def api_submit(request: Request, account: str, draft: Draft, idempotency_key: str = Header()):
        with store.connect(write=True) as db:
            user = actor(request, db)
            job = workspace.submit(db, user, workspace.account(db, user, account), draft, idempotency_key)
            return displayed(workspace.get_job(db, user, job), user)

    @app.get("/api/jobs/{job_id}")
    def api_job(request: Request, job_id: str):
        with store.connect() as db:
            user = actor(request, db)
            return displayed(workspace.get_job(db, user, job_id), user)

    @app.post("/api/jobs/{job_id}/review")
    def api_review(request: Request, job_id: str, review: ReviewInput):
        with store.connect(write=True) as db:
            user = actor(request, db)
            workspace.review(db, user, workspace.get_job(db, user, job_id), review.decision)
            return displayed(workspace.get_job(db, user, job_id), user)

    return app
