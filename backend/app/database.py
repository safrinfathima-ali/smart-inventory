from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import declarative_base, sessionmaker

from app.core.config import DATABASE_PATH, DATABASE_URL  # noqa: F401  (DATABASE_PATH kept for old imports)

IS_SQLITE = DATABASE_URL.startswith("sqlite")

if IS_SQLITE:
    # Local development database (a single file).
    engine = create_engine(
        DATABASE_URL,
        connect_args={"check_same_thread": False},
        hide_parameters=True,  # error messages never include submitted values
    )

    @event.listens_for(engine, "connect")
    def _enable_sqlite_foreign_keys(dbapi_connection, _record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")  # behave like PostgreSQL
        cursor.close()

else:
    # PostgreSQL (production). pre_ping + recycle: hosts such as Neon put the database
    # to sleep when idle, so dead connections are detected and replaced automatically.
    engine = create_engine(
        DATABASE_URL,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=5,
        pool_recycle=300,
        pool_timeout=30,
        hide_parameters=True,  # error messages never include emails, hashes or other values
        connect_args={"connect_timeout": 20, "application_name": "smart-inventory"},
    )

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)

Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_database() -> bool:
    """True if the database answers a trivial query."""
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except Exception:
        return False


# Import models so metadata knows about them
from app.models.user import User  # noqa: E402, F401
from app.models.product import Product  # noqa: E402, F401
from app.models.shopping_item import ShoppingItem  # noqa: E402, F401
from app.models.purchase import Purchase  # noqa: E402, F401
from app.models.notification import Notification  # noqa: E402, F401


# ─────────────────────────────────────────────────────────────────────────
# SQLite-only helpers (local development database).
# PostgreSQL schemas are created and upgraded with Alembic instead:
#     alembic upgrade head
# ─────────────────────────────────────────────────────────────────────────
def _table_exists(connection, table_name: str) -> bool:
    result = connection.execute(
        text("SELECT name FROM sqlite_master WHERE type='table' AND name=:name"),
        {"name": table_name},
    ).fetchone()
    return result is not None


def _columns(connection, table_name: str) -> set[str]:
    if not _table_exists(connection, table_name):
        return set()
    return {
        row[1]
        for row in connection.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
    }


def migrate_schema():
    """Safe additive migrations for existing SQLite databases."""
    with engine.begin() as connection:
        # Ensure users table exists (create_all handles new installs)
        # Add user_id to existing tables if missing.
        for table in ("products", "shopping_items", "purchases", "notifications"):
            cols = _columns(connection, table)
            if cols and "user_id" not in cols:
                # SQLite cannot add NOT NULL with FK easily on existing data.
                # Add as nullable first, then we can backfill later if needed.
                connection.execute(
                    text(f"ALTER TABLE {table} ADD COLUMN user_id INTEGER REFERENCES users(id)")
                )
                # Create index
                try:
                    connection.execute(
                        text(f"CREATE INDEX IF NOT EXISTS ix_{table}_user_id ON {table}(user_id)")
                    )
                except Exception:
                    pass

        # Shopping columns (legacy)
        cols = _columns(connection, "shopping_items")
        migrations = {
            "required_quantity": "ALTER TABLE shopping_items ADD COLUMN required_quantity FLOAT NOT NULL DEFAULT 1",
            "unit": "ALTER TABLE shopping_items ADD COLUMN unit VARCHAR NOT NULL DEFAULT 'Pieces'",
            "is_purchased": "ALTER TABLE shopping_items ADD COLUMN is_purchased BOOLEAN NOT NULL DEFAULT 0",
        }
        for column_name, sql in migrations.items():
            if column_name not in cols:
                connection.execute(text(sql))

        # User settings columns if older users table exists without them
        user_cols = _columns(connection, "users")
        if user_cols:
            user_migrations = {
                "theme": "ALTER TABLE users ADD COLUMN theme VARCHAR NOT NULL DEFAULT 'system'",
                "notify_low_stock": "ALTER TABLE users ADD COLUMN notify_low_stock BOOLEAN NOT NULL DEFAULT 1",
                "notify_expiry": "ALTER TABLE users ADD COLUMN notify_expiry BOOLEAN NOT NULL DEFAULT 1",
                "notify_shopping": "ALTER TABLE users ADD COLUMN notify_shopping BOOLEAN NOT NULL DEFAULT 1",
                "profile_picture": "ALTER TABLE users ADD COLUMN profile_picture TEXT",
                "is_active": "ALTER TABLE users ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT 1",
            }
            for col, sql in user_migrations.items():
                if col not in user_cols:
                    connection.execute(text(sql))


if IS_SQLITE:
    Base.metadata.create_all(bind=engine)
    migrate_schema()
