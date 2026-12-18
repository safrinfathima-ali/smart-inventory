import base64
import os
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import jwt
import pytest

from app.core.config import ALGORITHM, SECRET_KEY

BACKEND = Path(__file__).resolve().parent.parent
PNG = "data:image/png;base64," + base64.b64encode(b"\x89PNG fake but valid base64").decode()


def product(name="Milk", qty=5):
    return {"name": name, "brand": "B", "barcode": "123", "category": "Dairy", "quantity": qty,
            "unit": "Pieces", "expiry": "2030-01-01", "price": 10}


# ───────────────────────── authentication ─────────────────────────
def test_register_login_and_me(client, make_account):
    a = make_account(email="a@example.com")
    r = client.post("/api/auth/login", json={"email": "A@Example.com", "password": a.password})
    assert r.status_code == 200 and r.json()["user"]["email"] == "a@example.com"
    assert client.get("/api/auth/me", headers=a.h).json()["id"] == a.id
    assert "hashed_password" not in r.text


def test_duplicate_email_and_bad_input(client, make_account):
    make_account(email="dup@example.com")
    assert client.post("/api/auth/register", json={"email": "dup@example.com", "password": "CorrectHorse-42", "name": "x"}).status_code == 400
    short = client.post("/api/auth/register", json={"email": "s@example.com", "password": "short", "name": "x"})
    assert short.status_code == 422
    long = client.post("/api/auth/register", json={"email": "l@example.com", "password": "é" * 40, "name": "x"})
    assert long.status_code == 422  # > 72 bytes


def test_validation_errors_do_not_echo_passwords(client):
    secret = "my-secret-pw-1"
    r = client.post("/api/auth/register", json={"email": "not-an-email", "password": secret, "name": "x"})
    assert r.status_code == 422 and secret not in r.text and "input" not in r.text


def test_wrong_password_and_rate_limit(client, make_account):
    a = make_account(email="rl@example.com")
    for _ in range(8):
        assert client.post("/api/auth/login", json={"email": a.email, "password": "wrong-password"}).status_code == 401
    # 9th attempt is blocked even with the right password
    assert client.post("/api/auth/login", json={"email": a.email, "password": a.password}).status_code == 429
    # a different account is not affected
    b = make_account(email="other@example.com")
    assert client.post("/api/auth/login", json={"email": b.email, "password": b.password}).status_code == 200


def test_signup_rate_limit(client):
    codes = [client.post("/api/auth/register", json={"email": f"m{i}@example.com", "password": "CorrectHorse-42", "name": "x"}).status_code for i in range(22)]
    assert codes[:20] == [201] * 20 and codes[20:] == [429, 429]


def _token(**claims):
    base = {"sub": "1", "type": "access", "exp": datetime.now(timezone.utc) + timedelta(hours=1)}
    base.update(claims)
    return jwt.encode({k: v for k, v in base.items() if v is not None}, claims.pop("_key", SECRET_KEY), algorithm=ALGORITHM)


def test_bad_tokens_are_rejected(client, make_account):
    a = make_account()
    good_pv = jwt.decode(a.token, SECRET_KEY, algorithms=[ALGORITHM])["pv"]
    exp = datetime.now(timezone.utc)
    cases = {
        "expired": jwt.encode({"sub": str(a.id), "pv": good_pv, "type": "access", "exp": exp - timedelta(minutes=5)}, SECRET_KEY, algorithm=ALGORITHM),
        "wrong secret": jwt.encode({"sub": str(a.id), "pv": good_pv, "type": "access", "exp": exp + timedelta(hours=1)}, "x" * 40, algorithm=ALGORITHM),
        "no expiry": jwt.encode({"sub": str(a.id), "pv": good_pv, "type": "access"}, SECRET_KEY, algorithm=ALGORITHM),
        "wrong type": jwt.encode({"sub": str(a.id), "pv": good_pv, "type": "reset", "exp": exp + timedelta(hours=1)}, SECRET_KEY, algorithm=ALGORITHM),
        "non-numeric sub": jwt.encode({"sub": "abc", "pv": good_pv, "type": "access", "exp": exp + timedelta(hours=1)}, SECRET_KEY, algorithm=ALGORITHM),
        "missing pv": jwt.encode({"sub": str(a.id), "type": "access", "exp": exp + timedelta(hours=1)}, SECRET_KEY, algorithm=ALGORITHM),
        "wrong pv": jwt.encode({"sub": str(a.id), "pv": "0" * 16, "type": "access", "exp": exp + timedelta(hours=1)}, SECRET_KEY, algorithm=ALGORITHM),
        "unknown user": jwt.encode({"sub": "99999", "pv": good_pv, "type": "access", "exp": exp + timedelta(hours=1)}, SECRET_KEY, algorithm=ALGORITHM),
        "alg none": jwt.encode({"sub": str(a.id), "type": "access", "exp": exp + timedelta(hours=1)}, key=None, algorithm="none"),
        "garbage": "not.a.token",
    }
    for name, tok in cases.items():
        r = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}"})
        assert r.status_code == 401, f"{name} was accepted ({r.status_code})"
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers=a.h).status_code == 200


def test_change_password_invalidates_old_tokens(client, make_account):
    a = make_account(email="cp@example.com")
    assert client.post("/api/auth/change-password", headers=a.h, json={"current_password": "nope-nope-1", "new_password": "NewPassword-77"}).status_code == 400
    r = client.post("/api/auth/change-password", headers=a.h, json={"current_password": a.password, "new_password": "NewPassword-77"})
    assert r.status_code == 200
    new = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert client.get("/api/auth/me", headers=a.h).status_code == 401  # old token dead
    assert client.get("/api/auth/me", headers=new).status_code == 200
    assert client.post("/api/auth/login", json={"email": a.email, "password": "NewPassword-77"}).status_code == 200
    assert client.post("/api/auth/login", json={"email": a.email, "password": a.password}).status_code == 401


def test_password_reset_never_returns_tokens(client, make_account):
    a = make_account(email="fp@example.com")
    for email in (a.email, "nobody@example.com"):
        r = client.post("/api/auth/forgot-password", json={"email": email})
        assert r.status_code == 503 and "token" not in r.text.lower().replace("not available", "")
    assert client.post("/api/auth/reset-password", json={"token": "x" * 20, "new_password": "NewPassword-77"}).status_code == 503


def test_profile_picture_rules(client, make_account):
    a = make_account()
    assert client.patch("/api/auth/me", headers=a.h, json={"profile_picture": PNG}).status_code == 200
    for bad in ("https://evil.example/x.png", "data:text/html;base64,PHNjcmlwdD4=", "data:image/svg+xml;base64,PHN2Zz4=", "javascript:alert(1)"):
        assert client.patch("/api/auth/me", headers=a.h, json={"profile_picture": bad}).status_code == 422, bad
    huge = "data:image/png;base64," + "A" * 1_100_000
    assert client.patch("/api/auth/me", headers=a.h, json={"profile_picture": huge}).status_code == 422


# ───────────────────────── every protected route needs login ─────────────────────────
def test_all_protected_routes_require_login(client):
    public = {"/", "/api/health", "/api/health/db", "/api/auth/login", "/api/auth/register",
              "/api/auth/forgot-password", "/api/auth/reset-password"}
    checked = 0
    for path, methods in client.get("/openapi.json").json()["paths"].items():
        if path in public:
            continue
        concrete = path.replace("{product_id}", "1").replace("{item_id}", "1").replace("{purchase_id}", "1").replace("{notification_id}", "1")
        for method in methods:
            r = client.request(method.upper(), concrete, json={})
            assert r.status_code == 401, f"{method.upper()} {path} -> {r.status_code}"
            checked += 1
    assert checked >= 20


# ───────────────────────── data isolation between users ─────────────────────────
def _seed(client, acct):
    p = client.post("/api/products", headers=acct.h, json=product("Secret " + acct.email, qty=1)).json()
    # a low-stock product (quantity < 2) is added to the shopping list automatically
    s = client.get("/api/shopping/", headers=acct.h).json()[0]
    sp = client.post("/api/spending/", headers=acct.h, json={"product_name": "Bought " + acct.email, "category": "Food", "quantity": 1, "unit": "Pieces", "unit_price": 5, "total_price": 5, "purchase_date": "2026-01-02"}).json()
    return p, s, sp


def test_users_cannot_see_or_touch_each_others_data(client, make_account):
    a, b = make_account(email="alice@example.com"), make_account(email="bob@example.com")
    ap, ashop, asp = _seed(client, a)
    bp, bshop, bsp = _seed(client, b)
    assert ap["id"] != bp["id"]

    # lists contain only your own rows
    for url, key in (("/api/products", "name"), ("/api/spending/", "product_name")):
        rows = client.get(url, headers=b.h).json()
        assert rows and all("bob@example.com" in r[key] for r in rows), url
    shop = client.get("/api/shopping/", headers=b.h).json()
    assert all("alice@example.com" not in str(x) for x in shop)
    notes = client.get("/api/notifications/", headers=b.h).json()
    assert all("alice@example.com" not in str(n) for n in notes)
    assert client.get("/api/spending/summary", headers=b.h).json()["purchase_count"] == 1

    # direct access to Alice's rows by id is refused (404), and changes nothing
    aid, ashop_id, asp_id = ap["id"], ashop["id"], asp["id"]
    attempts = [
        ("GET", f"/api/products/{aid}", None),
        ("PUT", f"/api/products/{aid}", product("HACKED")),
        ("DELETE", f"/api/products/{aid}", None),
        ("PATCH", f"/api/products/{aid}/quantity", {"amount": 99}),
        ("PATCH", f"/api/shopping/{ashop_id}/quantity", {"required_quantity": 99}),
        ("POST", f"/api/shopping/{ashop_id}/purchase", {}),
        ("DELETE", f"/api/shopping/{ashop_id}", None),
        ("POST", f"/api/shopping/{aid}", None),
        ("PUT", f"/api/spending/{asp_id}", {"product_name": "HACKED", "category": "x", "quantity": 1, "unit": "u", "unit_price": 1, "total_price": 1, "purchase_date": "2026-01-02"}),
        ("DELETE", f"/api/spending/{asp_id}", None),
    ]
    for method, url, body in attempts:
        r = client.request(method, url, headers=b.h, json=body) if body is not None else client.request(method, url, headers=b.h)
        assert r.status_code in (403, 404), f"{method} {url} -> {r.status_code} {r.text[:120]}"

    a_note = client.get("/api/notifications/", headers=a.h).json()
    for n in a_note:
        assert client.put(f"/api/notifications/{n['id']}/read", headers=b.h).status_code in (403, 404)
        assert client.delete(f"/api/notifications/{n['id']}", headers=b.h).status_code in (403, 404)
    assert client.put("/api/notifications/read-all", headers=b.h).status_code == 200  # only marks Bob's

    # Alice's data is exactly as before
    assert client.get(f"/api/products/{aid}", headers=a.h).json()["name"] == "Secret alice@example.com"
    assert client.get(f"/api/products/{aid}", headers=a.h).json()["quantity"] == 1
    assert any(s["id"] == ashop_id for s in client.get("/api/shopping/", headers=a.h).json())
    assert any(s["id"] == asp_id for s in client.get("/api/spending/", headers=a.h).json())
    assert all(not n["is_read"] for n in client.get("/api/notifications/", headers=a.h).json())

    # export only contains your own data
    export = client.get("/api/backup/export", headers=b.h).json()
    assert "alice@example.com" not in str(export)
    assert "bob@example.com" in str(export)


def test_restore_only_affects_the_logged_in_user(client, make_account):
    a, b = make_account(email="ra@example.com"), make_account(email="rb@example.com")
    _seed(client, a)
    _seed(client, b)
    export = client.get("/api/backup/export", headers=b.h).json()
    r = client.post("/api/backup/restore", headers=b.h, json={**export, "replace_existing": True})
    assert r.status_code == 200
    assert len(client.get("/api/products", headers=a.h).json()) == 1  # Alice untouched
    assert len(client.get("/api/products", headers=b.h).json()) == 1  # Bob replaced, not duplicated
    # a malicious file cannot pick another owner
    evil = {"products": [{**product("Evil"), "user_id": a.id}], "replace_existing": False}
    client.post("/api/backup/restore", headers=b.h, json=evil)
    assert all(p["name"] != "Evil" for p in client.get("/api/products", headers=a.h).json())


def test_delete_account_removes_only_that_users_data(client, make_account):
    a, b = make_account(email="da@example.com"), make_account(email="db@example.com")
    _seed(client, a)
    _seed(client, b)
    assert client.delete("/api/auth/me", headers=a.h).status_code == 200
    assert client.get("/api/auth/me", headers=a.h).status_code == 401
    assert client.post("/api/auth/login", json={"email": a.email, "password": a.password}).status_code == 401
    assert len(client.get("/api/products", headers=b.h).json()) == 1
    assert len(client.get("/api/spending/", headers=b.h).json()) == 1


# ───────────────────────── hardening ─────────────────────────
def test_limits_and_headers(client, make_account):
    a = make_account()
    too_many = {"products": [{}] * 20_001}
    assert client.post("/api/backup/restore", headers=a.h, json=too_many).status_code == 422
    big = client.post("/api/auth/login", content=b"x" * 9_000_000, headers={"Content-Type": "application/json"})
    assert big.status_code == 413
    r = client.get("/api/products", headers=a.h)
    assert r.headers["cache-control"] == "no-store" and r.headers["x-content-type-options"] == "nosniff"
    assert client.get("/api/health").json()["status"] == "healthy"
    assert client.get("/api/health/db").json() == {"database": "ok"}


def test_unexpected_errors_are_generic(client):
    from fastapi import FastAPI  # noqa: F401
    from app.main import app

    def boom():
        raise RuntimeError("secret detail: password=hunter2")

    app.add_api_route("/api/_boom", boom, methods=["GET"])
    from fastapi.testclient import TestClient

    r = TestClient(app, raise_server_exceptions=False).get("/api/_boom")
    assert r.status_code == 500 and "hunter2" not in r.text and "Traceback" not in r.text


def _run_isolated(code: str, **env):
    full = {k: v for k, v in os.environ.items() if k not in ("SECRET_KEY", "DATABASE_URL", "CORS_ORIGINS", "ENVIRONMENT", "TEST_DATABASE_URL")}
    full.update(env)
    return subprocess.run([sys.executable, "-c", code], cwd=BACKEND, env=full, capture_output=True, text=True, timeout=120)


def test_production_refuses_to_start_without_secrets():
    r = _run_isolated("import app.core.config", ENVIRONMENT="production", DATABASE_URL="sqlite:///x.db")
    assert r.returncode != 0 and "SECRET_KEY" in r.stderr
    r = _run_isolated("import app.core.config", ENVIRONMENT="production", SECRET_KEY="a" * 40)
    assert r.returncode != 0 and "DATABASE_URL" in r.stderr
    r = _run_isolated("import app.core.config", ENVIRONMENT="production", SECRET_KEY="short", DATABASE_URL="sqlite:///x.db")
    assert r.returncode != 0 and "too short" in r.stderr
    r = _run_isolated("import app.core.config", ENVIRONMENT="production", SECRET_KEY="a" * 40, DATABASE_URL="sqlite:///x.db", CORS_ORIGINS="*")
    assert r.returncode != 0 and "never '*'" in r.stderr


def test_production_cors_docs_and_urls():
    code = (
        "from fastapi.testclient import TestClient\n"
        "from app.main import app\n"
        "c = TestClient(app)\n"
        "print('docs', c.get('/docs').status_code, c.get('/openapi.json').status_code, c.get('/redoc').status_code)\n"
        "good = c.options('/api/products', headers={'Origin': 'https://app.example.com', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization'})\n"
        "bad = c.options('/api/products', headers={'Origin': 'https://evil.example.com', 'Access-Control-Request-Method': 'GET'})\n"
        "print('good', good.status_code, good.headers.get('access-control-allow-origin'), good.headers.get('access-control-allow-credentials'))\n"
        "print('bad', bad.status_code, bad.headers.get('access-control-allow-origin'))\n"
        "from app.database import engine\n"
        "print('driver', engine.url.drivername)\n"
    )
    # This check never connects to the database, so a placeholder address is enough.
    db = os.getenv("TEST_DATABASE_URL") or "postgresql://user:password@localhost:5432/placeholder"
    r = _run_isolated(code, ENVIRONMENT="production", SECRET_KEY="k" * 48, DATABASE_URL=db, CORS_ORIGINS="https://app.example.com/")
    assert r.returncode == 0, r.stderr[-600:]
    out = r.stdout
    assert "docs 404 404 404" in out
    assert "good 200 https://app.example.com None" in out
    assert "bad 400 None" in out
    assert "driver postgresql+psycopg" in out
