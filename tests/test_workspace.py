import hmac
import json
import os
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from app.auth import Config, DEMO_PASSWORD, password_hash
from app.db import Store, now_ms
from app.main import create_app

ACCOUNT = "demo-business"
PHONE = "15550102030"
ORIGIN = "https://workspace.example"


def sign_in(client, name="operator", workspace="demo", password=DEMO_PASSWORD, code=""):
    return client.post("/login", data=dict(workspace=workspace, username=name, password=password, code=code), follow_redirects=False)


def draft(client, account=ACCOUNT, key="test", **changes):
    payload = dict(operation="personal_message", target="Aisha", phone=PHONE, text="Your order is ready.")
    payload.update(changes)
    return client.post(f"/api/accounts/{account}/jobs", json=payload, headers={"Idempotency-Key": key})


@pytest.fixture
def demo(tmp_path):
    config = Config.load({"DATABASE_PATH": str(tmp_path / "demo.sqlite")})
    app = create_app(config)
    with TestClient(app) as operator, TestClient(app) as reviewer:
        assert sign_in(operator).status_code == 303
        assert sign_in(reviewer, "reviewer").status_code == 303
        yield app.state.workspace, operator, reviewer


def test_operator_review_simulator_and_completion(demo):
    workspace, operator, reviewer = demo
    assert operator.get("/").status_code == 200
    assert "<script" not in operator.get("/").text
    assert "WhatsApp actions" in operator.get("/").text
    job = draft(operator).json()
    assert job["status"] == "awaiting_approval"
    link = "/jobs/" + job["id"]
    assert draft(operator).json()["id"] == job["id"]
    assert draft(operator, text="Different text").status_code == 409
    assert operator.post(link + "/open", follow_redirects=False).status_code == 409
    assert operator.post(link + "/review", data={"decision": "approve"}).status_code == 403
    assert reviewer.post(link + "/review", data={"decision": "approve"}, follow_redirects=False).status_code == 303
    assert reviewer.post(link + "/open", follow_redirects=False).status_code == 403
    opened = operator.post(link + "/open", follow_redirects=False)
    assert opened.headers["location"] == link + "?opened=demo"
    assert operator.post(link + "/complete", data={"evidence": "Reviewed synthetic action."}, follow_redirects=False).status_code == 303
    assert "Reviewed synthetic action." in operator.get(link).text
    assert operator.get("/api" + link).json()["status"] == "succeeded"
    assert operator.post(link + "/complete", data={"evidence": "Repeat"}).status_code == 409
    assert "Your order is ready." in operator.get(f"/accounts/{ACCOUNT}/activity").text
    with workspace.store.connect() as db:
        assert workspace.store.verify(db)["demo"]


def test_pause_opt_out_and_future_schedule(demo):
    workspace, operator, reviewer = demo
    job = draft(operator, key="future", due=(datetime.now(UTC) + timedelta(hours=3)).isoformat(), timezone="Asia/Karachi").json()
    link = "/jobs/" + job["id"]
    reviewer.post(link + "/review", data={"decision": "approve"})
    assert operator.post(link + "/open", follow_redirects=False).status_code == 409
    assert operator.post(f"/accounts/{ACCOUNT}/contacts", data={"phone": PHONE, "consent": "opted_out", "source": "User request"}).status_code == 200
    assert draft(operator, key="no-consent").status_code == 409
    assert reviewer.get(f"/accounts/{ACCOUNT}/contacts").status_code == 403
    assert operator.post("/settings", data={"stopped": "true", "retention_days": 90}).status_code == 403
    assert "User request" in operator.get(f"/accounts/{ACCOUNT}/contacts?phone={PHONE}").text
    assert draft(operator, key="invalid", operation="group_change").status_code == 422
    assert operator.post("/login", content=b"x" * 65537).status_code == 413
    with workspace.store.connect() as db:
        assert db.execute("SELECT status FROM jobs WHERE id=?", (job["id"],)).fetchone()[0] == "queued"


def totp(code_key):
    step = now_ms() // 30000
    mac = hmac.digest(code_key, step.to_bytes(8, "big"), "sha1")
    offset = mac[-1] & 15
    return f"{(int.from_bytes(mac[offset:offset + 4]) & 0x7fffffff) % 1000000:06}"


@pytest.mark.skipif(os.name != "posix", reason="Live configuration checks POSIX private file permissions")
def test_live_links_require_consent_review_scope_and_origin(tmp_path):
    import base64

    password = "personal test passphrase"
    hashed = password_hash(password)
    users = tmp_path / "users.json"
    keys = [b"x" * 20, b"y" * 20, b"z" * 20]
    users.write_text(json.dumps([
        {"id": name, "workspace": ws, "role": role, "hash": hashed, "totp": base64.b32encode(key).decode()}
        for (name, ws, role), key in zip(
            [("owner", "home", "owner"), ("reviewer", "home", "reviewer"), ("other", "other", "owner")], keys)
    ]))
    users.chmod(0o600)
    config = Config.load({"APP_MODE": "live", "APP_ORIGIN": ORIGIN, "USERS_FILE": str(users),
                          "DATABASE_PATH": str(tmp_path / "live.sqlite"), "INTEGRITY_KEY": "ab" * 32})
    app = create_app(config)
    opts = {"base_url": ORIGIN, "headers": {"Origin": ORIGIN}}
    with TestClient(app, **opts) as owner, TestClient(app, **opts) as reviewer, TestClient(app, **opts) as other:
        response = sign_in(owner, "owner", "home", password, totp(keys[0]))
        assert response.status_code == 303
        assert "__Host-wa_python_session=" in response.headers["set-cookie"]
        assert sign_in(owner, "owner", "home", password, totp(keys[0])).status_code == 401
        assert sign_in(reviewer, "reviewer", "home", password, totp(keys[1])).status_code == 303
        assert sign_in(other, "other", "other", password, totp(keys[2])).status_code == 303
        assert owner.post("/accounts", data={"name": "Personal"}, headers={"Origin": "https://sibling.example"}).status_code == 403
        assert owner.post("/accounts", data={"name": "Personal"}).status_code == 200
        account = owner.get("/api/accounts").json()[0]["id"]
        assert other.get("/api/accounts").json() == []
        assert draft(other, account).status_code == 404
        assert draft(owner, account).status_code == 409
        owner.post(f"/accounts/{account}/contacts", data={"phone": PHONE, "consent": "opted_in", "source": "Confirmed with contact"})
        job = draft(owner, account, text="A & B + café").json()
        link = "/jobs/" + job["id"]
        assert owner.post(link + "/open", follow_redirects=False).status_code == 409
        assert other.get("/api" + link).status_code == 404
        assert reviewer.post("/api" + link + "/review", json={"decision": "approve"}).status_code == 200
        response = owner.post(link + "/open", follow_redirects=False)
        assert response.headers["location"] == f"https://wa.me/{PHONE}"
        response = owner.post(link + "/open", data={"prefill": "true"}, follow_redirects=False)
        assert parse_qs(urlsplit(response.headers["location"]).query) == {"text": ["A & B + café"]}
        owner.post("/settings", data={"stopped": "true", "retention_days": 90})
        assert owner.post(link + "/open", follow_redirects=False).status_code == 409


def test_existing_audit_keys_and_records_remain_readable(tmp_path):
    path = tmp_path / "demo.sqlite"
    old = Store(path, None)
    old.prepare(True)
    payload = '{"action":{"kind":"text","phone":"15550102030","text":"Historic"},"timezone":"UTC"}'
    with old.connect(write=True) as db:
        db.execute("INSERT INTO accounts(id,workspace,name,mode) VALUES ('archived','demo','Historic account','meta')")
        db.execute("""INSERT INTO jobs(id,workspace,account,actor,idempotency,request_hash,payload,status,due,expires,created,updated)
                      VALUES('historic','demo','archived','operator','legacy','digest',?,'queued',0,1,0,0)""", (payload,))
        old.audit(db, "demo", "operator", "legacy.event", "archived")
        checkpoint = old.verify(db)
    config = Config.load({"DATABASE_PATH": str(path)})
    with TestClient(create_app(config)) as client:
        sign_in(client)
        assert client.get("/api/jobs/historic").json()["status"] == "legacy"
        assert client.get("/accounts/archived/drafts/new").status_code == 409
        assert client.post("/jobs/historic/open", follow_redirects=False).status_code == 409
        with old.connect() as db:
            assert old.verify(db, checkpoint)
            assert db.execute("SELECT payload FROM jobs WHERE id='historic'").fetchone()[0] == payload


def test_scheduler_rechecks_approval_content_and_refuses_tampered_job(demo):
    workspace, operator, reviewer = demo
    job = draft(operator, key="tamper").json()
    link = "/jobs/" + job["id"]
    assert reviewer.post(link + "/review", data={"decision": "approve"}, follow_redirects=False).status_code == 303
    with workspace.store.connect(write=True) as db:
        db.execute("UPDATE jobs SET payload=json_set(payload,'$.action.text','Different') WHERE id=?", (job["id"],))
    assert operator.post(link + "/open", follow_redirects=False).status_code == 409
    assert operator.post(link + "/complete", data={"evidence": "Fake completion"}).status_code == 409


def test_demo_starts_without_descriptor_chmod(tmp_path, monkeypatch):
    monkeypatch.delattr(os, "fchmod", raising=False)
    config = Config.load({"DATABASE_PATH": str(tmp_path / "demo.sqlite")})
    with TestClient(create_app(config)) as client:
        assert client.get("/healthz").json() == {"status": "ok"}
        assert sign_in(client).status_code == 303
        assert draft(client, timezone="Asia/Karachi").status_code == 201
