"""Password reset by e-mail. The e-mail provider is replaced by a stand-in here, so these
tests prove OUR side (tokens, limits, links, one-time use). They cannot prove that
Brevo delivers to a real inbox: that is tested manually after deployment."""
import json
import threading
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from app.core import config, mailer
from app.core.security import create_access_token, create_password_reset_token
from app.database import SessionLocal
from app.models.user import User
from app.routes import auth as auth_routes

SITE = "https://smart-inventory.example.workers.dev"


@pytest.fixture()
def outbox(monkeypatch):
    sent = []
    monkeypatch.setattr(auth_routes, "PASSWORD_RESET_ENABLED", True)
    monkeypatch.setattr(auth_routes, "FRONTEND_URL", SITE)
    monkeypatch.setattr(auth_routes, "send_email", lambda *a, **k: sent.append(a) or True)
    return sent


def token_from(outbox_item):
    text = outbox_item[3]
    return text.split("#reset-token=")[1].split()[0]


def reset(client, token, pw="BrandNewPass-99"):
    return client.post("/api/auth/reset-password", json={"token": token, "new_password": pw})


def test_disabled_until_configured(client, make_account):
    a = make_account(email="off@example.com")
    assert client.post("/api/auth/forgot-password", json={"email": a.email}).status_code == 503
    assert client.post("/api/auth/reset-password", json={"token": "x" * 30, "new_password": "BrandNewPass-99"}).status_code == 503


def test_same_answer_for_known_and_unknown_email(client, make_account, outbox):
    a = make_account(email="known@example.com")
    known = client.post("/api/auth/forgot-password", json={"email": "KNOWN@example.com"})
    unknown = client.post("/api/auth/forgot-password", json={"email": "nobody@example.com"})
    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json()
    assert len(outbox) == 1 and outbox[0][0] == a.email  # only the real account got an e-mail
    assert "token" not in known.text.lower() and "reset-token" not in known.text


def test_email_contains_a_link_to_the_configured_site_only(client, make_account, outbox, monkeypatch):
    make_account(email="link@example.com", name="Ann <script>alert(1)</script>")
    client.post("/api/auth/forgot-password", json={"email": "link@example.com"},
                headers={"Host": "evil.example", "Origin": "https://evil.example"})
    _to, _name, subject, text, html = outbox[0]
    assert text.count(SITE + "/#reset-token=") == 1 and "evil.example" not in text + html
    assert "<script>" not in html and "&lt;script&gt;" in html  # the user's name cannot inject HTML
    assert "Reset your Smart Inventory password" == subject and "60 minutes" in text


def test_full_flow_works_once(client, make_account, outbox):
    a = make_account(email="flow@example.com")
    client.post("/api/auth/forgot-password", json={"email": a.email})
    token = token_from(outbox[0])

    r = reset(client, token)
    assert r.status_code == 200 and "password has been changed" in r.json()["message"]

    assert client.post("/api/auth/login", json={"email": a.email, "password": "BrandNewPass-99"}).status_code == 200
    assert client.post("/api/auth/login", json={"email": a.email, "password": a.password}).status_code == 401
    assert client.get("/api/auth/me", headers=a.h).status_code == 401  # old sessions are signed out
    assert reset(client, token).status_code == 400  # the same link cannot be used twice


def test_bad_tokens_are_rejected(client, make_account, outbox):
    a = make_account(email="bad@example.com")
    db = SessionLocal()
    user = db.query(User).filter(User.email == a.email).first()
    expired = create_access_token({"sub": str(user.id), "pv": "x", "type": "reset"}, expires_delta=timedelta(minutes=-5))
    real_but_expired = create_password_reset_token(user)  # valid, used below after a password change
    db.close()
    login_token = a.token  # a LOGIN token must not work as a reset token
    for name, tok in {"expired": expired, "login token": login_token, "garbage": "not.a.token.at.all"}.items():
        assert reset(client, tok).status_code == 400, name
    # a reset token cannot be used to sign in
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {real_but_expired}"}).status_code == 401
    # changing the password by another route invalidates older reset links
    assert client.post("/api/auth/change-password", headers=a.h, json={"current_password": a.password, "new_password": "ChangedPass-55"}).status_code == 200
    assert reset(client, real_but_expired).status_code == 400


def test_deleted_account_and_weak_passwords(client, make_account, outbox):
    a = make_account(email="gone@example.com")
    client.post("/api/auth/forgot-password", json={"email": a.email})
    token = token_from(outbox[0])
    assert reset(client, token, "short").status_code == 422
    assert reset(client, token, "é" * 40).status_code == 422
    assert client.delete("/api/auth/me", headers=a.h).status_code == 200
    assert reset(client, token).status_code == 400


def test_rate_limits(client, make_account, outbox):
    a = make_account(email="spam@example.com")
    codes = [client.post("/api/auth/forgot-password", json={"email": a.email}).status_code for _ in range(7)]
    assert codes == [200] * 5 + [429] * 2 and len(outbox) == 5
    for _ in range(10):
        assert reset(client, "a" * 40).status_code == 400
    assert reset(client, "a" * 40).status_code == 429


class _Capture(BaseHTTPRequestHandler):
    seen: list = []
    reply = 201

    def do_POST(self):
        body = self.rfile.read(int(self.headers["content-length"]))
        _Capture.seen.append({"headers": {k.lower(): v for k, v in self.headers.items()}, "json": json.loads(body)})
        self.send_response(_Capture.reply)
        self.end_headers()
        self.wfile.write(b'{"messageId":"stub"}')

    def log_message(self, *a):
        pass


def test_sender_talks_to_the_provider_correctly(monkeypatch, caplog):
    server = HTTPServer(("127.0.0.1", 0), _Capture)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    _Capture.seen.clear()
    secret = "fake-test-key-not-real-123456"
    monkeypatch.setattr(config, "BREVO_API_URL", f"http://127.0.0.1:{server.server_port}/v3/smtp/email")
    monkeypatch.setattr(config, "BREVO_API_KEY", secret)
    monkeypatch.setattr(config, "EMAIL_FROM_ADDRESS", "no-reply@example.com")
    subject, text, html = mailer.build_reset_email("Ann", SITE + "/#reset-token=abc", 60)
    assert mailer.send_email("ann@example.com", "Ann", subject, text, html) is True
    sent = _Capture.seen[0]
    assert sent["headers"]["api-key"] == secret
    assert sent["json"]["sender"] == {"name": "Smart Inventory", "email": "no-reply@example.com"}
    assert sent["json"]["to"] == [{"email": "ann@example.com", "name": "Ann"}]
    assert "reset-token=abc" in sent["json"]["textContent"] and "reset-token=abc" in sent["json"]["htmlContent"]

    _Capture.reply = 401  # provider rejects the key
    assert mailer.send_email("ann@example.com", "Ann", subject, text, html) is False
    _Capture.reply = 201
    server.shutdown()
    assert mailer.send_email("ann@example.com", "Ann", subject, text, html) is False  # provider unreachable
    assert secret not in caplog.text and "ann@example.com" not in caplog.text and "reset-token" not in caplog.text


class _Reject(BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers["content-length"]))
        self.send_response(401)
        self.end_headers()
        # shaped like Brevo's real error answers, with things that must never reach a log
        self.wfile.write(json.dumps({
            "code": "unauthorized",
            "message": "We have detected you are using an unrecognised IP address 203.0.113.9. "
                       "Contact ann@example.com. key=the-secret-key-value-123",
        }).encode())

    def log_message(self, *a):
        pass


def test_brevo_reason_is_logged_but_secrets_are_not(monkeypatch, caplog):
    server = HTTPServer(("127.0.0.1", 0), _Reject)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    secret = "the-secret-key-value-123"
    monkeypatch.setattr(config, "BREVO_API_URL", f"http://127.0.0.1:{server.server_port}/v3/smtp/email")
    monkeypatch.setattr(config, "BREVO_API_KEY", secret)
    monkeypatch.setattr(config, "EMAIL_FROM_ADDRESS", "no-reply@example.com")
    with caplog.at_level("ERROR", logger="smart_inventory.email"):
        ok = mailer.send_email("ann@example.com", "Ann", "s", "t", "h")
    server.shutdown()
    assert ok is False
    assert "HTTP 401" in caplog.text and "code=unauthorized" in caplog.text
    assert "unrecognised IP address" in caplog.text  # Brevo's reason is now visible
    assert secret not in caplog.text and "ann@example.com" not in caplog.text and "<email>" in caplog.text


def test_api_key_format_hint(monkeypatch):
    monkeypatch.setattr(config, "BREVO_API_KEY", "xkeysib-" + "a" * 40)
    assert mailer.describe_api_key()[0] == "info"
    monkeypatch.setattr(config, "BREVO_API_KEY", "xsmtpsib-" + "a" * 40)
    level, text = mailer.describe_api_key()
    assert level == "error" and "SMTP key" in text and "a" * 10 not in text
    monkeypatch.setattr(config, "BREVO_API_KEY", "something-else")
    assert mailer.describe_api_key()[0] == "warning"


def test_quotes_around_the_key_are_ignored():
    import os
    import subprocess
    import sys

    env = {k: v for k, v in os.environ.items() if k not in ("DATABASE_URL", "TEST_DATABASE_URL")}
    env.update(ENVIRONMENT="development", SECRET_KEY="k" * 40, BREVO_API_KEY='  "abc123"  ')
    out = subprocess.run([sys.executable, "-c", "from app.core import config; print(repr(config.BREVO_API_KEY))"],
                         capture_output=True, text=True, env=env, cwd=str(__import__("pathlib").Path(__file__).resolve().parent.parent))
    assert out.stdout.strip() == "'abc123'", out.stderr[-300:]
