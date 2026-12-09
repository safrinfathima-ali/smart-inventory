
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.orm import declarative_base, sessionmaker


BASE_DIR = Path(__file__).resolve().parent.parent
DATABASE_PATH = BASE_DIR / "inventory.db"

DATABASE_URL = f"sqlite:///{DATABASE_PATH.as_posix()}"

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False},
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


# Register database models
from app.models.product import Product
from app.models.shopping_item import ShoppingItem
from app.models.purchase import Purchase
from app.models.notification import Notification


def migrate_shopping_table():
    with engine.begin() as connection:
        columns = {
            row[1]
            for row in connection.execute(
                text("PRAGMA table_info(shopping_items)")
            ).fetchall()
        }

        migrations = {
            "required_quantity": (
                "ALTER TABLE shopping_items "
                "ADD COLUMN required_quantity FLOAT NOT NULL DEFAULT 1"
            ),
            "unit": (
                "ALTER TABLE shopping_items "
                "ADD COLUMN unit VARCHAR NOT NULL DEFAULT 'Pieces'"
            ),
            "is_purchased": (
                "ALTER TABLE shopping_items "
                "ADD COLUMN is_purchased BOOLEAN NOT NULL DEFAULT 0"
            ),
        }

        for column_name, migration_sql in migrations.items():
            if column_name not in columns:
                connection.execute(text(migration_sql))


Base.metadata.create_all(bind=engine)

migrate_shopping_table()
