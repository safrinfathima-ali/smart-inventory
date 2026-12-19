"""Application settings.

Everything that differs between your laptop and the live server is read from
ENVIRONMENT VARIABLES (or from an optional `backend/.env` file for local work).
No secret value lives in the source code.
"""
import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent.parent  # the backend/ folder


def _load_dotenv(path: Path) -> None:
    """Tiny .env reader: KEY=value lines. Real environment variables always win."""
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        os.environ.setdefault(key, value)


_load_dotenv(BASE_DIR / ".env")


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, "").strip() or default)
    except ValueError:
        raise RuntimeError(f"{name} must be a whole number.") from None


# ── Environment ────────────────────────────────────────────────────────────
ENVIRONMENT = os.getenv("ENVIRONMENT", "development").strip().lower()
IS_PRODUCTION = ENVIRONMENT == "production"

# ── JWT secret ─────────────────────────────────────────────────────────────
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = _int("ACCESS_TOKEN_EXPIRE_MINUTES", 60 * 24 * 7)  # 7 days


def _resolve_secret_key() -> str:
    key = os.getenv("SECRET_KEY", "").strip()
    if key:
        if len(key) < 32:
            raise RuntimeError("SECRET_KEY is too short. Use at least 32 random characters.")
        return key
    if IS_PRODUCTION:
        raise RuntimeError(
            "SECRET_KEY is not set. Production will not start without it. "
            "Generate one with: python -c \"import secrets; print(secrets.token_urlsafe(48))\""
        )
    # Development only: create a random key once and keep it in a git-ignored file,
    # so you stay logged in when the server restarts.
    key_file = BASE_DIR / ".dev_secret_key"
    if key_file.is_file() and len(key_file.read_text().strip()) >= 32:
        return key_file.read_text().strip()
    key = secrets.token_urlsafe(48)
    key_file.write_text(key)
    return key


SECRET_KEY = _resolve_secret_key()

# ── Database ───────────────────────────────────────────────────────────────
DATABASE_PATH = BASE_DIR / "inventory.db"  # local SQLite file (development only)


def normalize_database_url(url: str) -> str:
    """Accept the URL exactly as Neon/Render show it and make SQLAlchemy happy."""
    url = url.strip().strip("\"'")
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


def _resolve_database_url() -> str:
    url = os.getenv("DATABASE_URL", "").strip()
    if url:
        return normalize_database_url(url)
    if IS_PRODUCTION:
        raise RuntimeError("DATABASE_URL is not set. Production needs a PostgreSQL database URL.")
    return f"sqlite:///{DATABASE_PATH.as_posix()}"


DATABASE_URL = _resolve_database_url()

# ── CORS: which websites may call this API from a browser ──────────────────
_DEV_ORIGINS = [
    "http://localhost:5173", "http://127.0.0.1:5173",
    "https://localhost:5173", "https://127.0.0.1:5173",
    "http://localhost:4173", "http://127.0.0.1:4173",
]


def _resolve_cors_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "")
    origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    if "*" in origins:
        raise RuntimeError("CORS_ORIGINS must list exact website addresses, never '*'.")
    if IS_PRODUCTION:
        return origins  # production: ONLY what you list
    return origins or _DEV_ORIGINS


CORS_ORIGINS = _resolve_cors_origins()

# ── Limits ─────────────────────────────────────────────────────────────────
MAX_REQUEST_BYTES = _int("MAX_REQUEST_BYTES", 8_000_000)  # largest request body accepted

# ── Password-reset e-mail (sent through Brevo's HTTPS API; no SMTP ports needed) ──
BREVO_API_URL = os.getenv("BREVO_API_URL", "https://api.brevo.com/v3/smtp/email").strip()
BREVO_API_KEY = os.getenv("BREVO_API_KEY", "").strip().strip("\"'").strip()
EMAIL_FROM_ADDRESS = os.getenv("EMAIL_FROM_ADDRESS", "").strip()
EMAIL_FROM_NAME = os.getenv("EMAIL_FROM_NAME", "Smart Inventory").strip() or "Smart Inventory"
# Public address of the website. Reset links are built ONLY from this value, never from
# the incoming request, so nobody can trick the server into e-mailing a link to another site.
FRONTEND_URL = os.getenv("FRONTEND_URL", "").strip().rstrip("/")
PASSWORD_RESET_EXPIRE_MINUTES = _int("PASSWORD_RESET_EXPIRE_MINUTES", 60)

if IS_PRODUCTION:
    if FRONTEND_URL and not FRONTEND_URL.startswith("https://"):
        raise RuntimeError("FRONTEND_URL must start with https:// in production.")
    if BREVO_API_URL != "https://api.brevo.com/v3/smtp/email":
        raise RuntimeError("BREVO_API_URL must not be changed in production.")
if EMAIL_FROM_ADDRESS and "@" not in EMAIL_FROM_ADDRESS:
    raise RuntimeError("EMAIL_FROM_ADDRESS must be an e-mail address.")

# Password reset only works when everything it needs is configured.
PASSWORD_RESET_ENABLED = bool(BREVO_API_KEY and EMAIL_FROM_ADDRESS and FRONTEND_URL)
