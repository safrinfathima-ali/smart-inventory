"""Test setup. By default the tests use a throw-away SQLite file.

To run them against PostgreSQL instead, set TEST_DATABASE_URL (use an EMPTY test
database, never your real one: every table is wiped after each test).
"""
import os
import tempfile
from pathlib import Path

import pytest

_test_url = os.getenv("TEST_DATABASE_URL", "").strip()
if _test_url:
    os.environ["DATABASE_URL"] = _test_url
else:
    _tmp = Path(tempfile.mkdtemp()) / "test.db"
    os.environ["DATABASE_URL"] = f"sqlite:///{_tmp.as_posix()}"
os.environ["ENVIRONMENT"] = "development"
os.environ["SECRET_KEY"] = "test-secret-key-that-is-long-enough-1234567890"
os.environ.pop("CORS_ORIGINS", None)

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core import ratelimit  # noqa: E402
from app.database import IS_SQLITE, Base, engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def _schema():
    if not IS_SQLITE:
        from alembic import command
        from alembic.config import Config

        Base.metadata.drop_all(engine)
        with engine.begin() as conn:
            conn.execute(text("DROP TABLE IF EXISTS alembic_version"))
        cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
        command.upgrade(cfg, "head")
    yield


@pytest.fixture(autouse=True)
def _clean():
    for limiter in (ratelimit.login_failures, ratelimit.signups, ratelimit.reset_requests_email,
                    ratelimit.reset_requests_ip, ratelimit.reset_failures):
        limiter._events.clear()
    yield
    with engine.begin() as conn:
        if IS_SQLITE:
            for table in reversed(Base.metadata.sorted_tables):
                conn.execute(table.delete())
        else:
            names = ", ".join(t.name for t in Base.metadata.sorted_tables)
            conn.execute(text(f"TRUNCATE {names} RESTART IDENTITY CASCADE"))


@pytest.fixture()
def client():
    return TestClient(app)


class Account:
    def __init__(self, client, email, password="CorrectHorse-42", name="Tester"):
        self.client, self.email, self.password = client, email, password
        r = client.post("/api/auth/register", json={"email": email, "password": password, "name": name})
        assert r.status_code == 201, r.text
        self.token = r.json()["access_token"]
        self.id = r.json()["user"]["id"]

    @property
    def h(self):
        return {"Authorization": f"Bearer {self.token}"}


@pytest.fixture()
def make_account(client):
    counter = {"n": 0}

    def _make(**kw):
        counter["n"] += 1
        return Account(client, kw.pop("email", f"user{counter['n']}@example.com"), **kw)

    return _make
