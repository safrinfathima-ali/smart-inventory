"""Smart Inventory database tools (migrate, backup, restore, counts).

Run from the backend folder, with the virtual environment active:

    python scripts/db_tools.py counts
    python scripts/db_tools.py migrate --sqlite inventory.db --orphans stop --dry-run
    python scripts/db_tools.py migrate --sqlite inventory.db --orphans skip
    python scripts/db_tools.py backup
    python scripts/db_tools.py restore --file backups/<file>.json.gz

The target database is always the one in the DATABASE_URL environment variable.

Safety rules built into this tool:
  * Your SQLite file is opened READ-ONLY and is never changed or deleted.
  * A timestamped copy of it is saved in backend/backups/ before anything else.
  * The target tables must be EMPTY. Nothing is ever overwritten or deleted.
  * All rows are copied in ONE transaction and checked row-by-row before the
    transaction is committed. Any mismatch cancels everything.
"""
import argparse
import gzip
import hashlib
import json
import os
import shutil
import sqlite3
import sys
from datetime import date, datetime, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import create_engine, func, select, text  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402

BACKUP_DIR = BACKEND_DIR / "backups"


# ── helpers ────────────────────────────────────────────────────────────────
def say(message: str = "") -> None:
    print(message, flush=True)


def fail(message: str) -> "None":
    say(f"\nSTOPPED: {message}")
    sys.exit(1)


def load_app_metadata():
    from app.database import Base  # imports every model

    return Base.metadata


def target_engine():
    from app.core.config import DATABASE_URL

    return create_engine(DATABASE_URL, pool_pre_ping=True, connect_args=(
        {} if DATABASE_URL.startswith("sqlite") else {"connect_timeout": 30}
    )), DATABASE_URL


def describe(url: str) -> str:
    u = make_url(url)
    if u.drivername.startswith("sqlite"):
        return f"SQLite file {u.database}"
    return f"{u.drivername.split('+')[0]} database '{u.database}' on host '{u.host}'"


def normalize(value):
    """One canonical form for comparing values from different databases."""
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc).isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float):
        return repr(value)
    return value


def table_counts(conn, tables) -> dict[str, int]:
    return {t.name: conn.execute(select(func.count()).select_from(t)).scalar_one() for t in tables}


def fingerprint(rows: list[dict]) -> str:
    h = hashlib.sha256()
    for row in sorted(rows, key=lambda r: r.get("id") or 0):
        h.update(json.dumps({k: normalize(v) for k, v in sorted(row.items())}, default=str).encode())
    return h.hexdigest()[:16]


def sqlite_readonly_engine(path: Path):
    uri = path.resolve().as_uri() + "?mode=ro"
    return create_engine("sqlite://", creator=lambda: sqlite3.connect(uri, uri=True))


def reset_sequences(conn, tables) -> None:
    if conn.dialect.name != "postgresql":
        return
    for t in tables:
        if "id" in t.c:
            conn.execute(text(
                f"SELECT setval(pg_get_serial_sequence('{t.name}', 'id'), "
                f"(SELECT COALESCE(MAX(id), 1) FROM {t.name}), "
                f"(SELECT MAX(id) IS NOT NULL FROM {t.name}))"
            ))


def insert_all(conn, tables, rows_by_table) -> None:
    for t in tables:
        rows = rows_by_table.get(t.name, [])
        for i in range(0, len(rows), 500):
            conn.execute(t.insert(), rows[i:i + 500])
    reset_sequences(conn, tables)


def verify_copy(conn, tables, rows_by_table) -> list[str]:
    """Read everything back from the target and compare with what we meant to copy."""
    problems = []
    for t in tables:
        expected = rows_by_table.get(t.name, [])
        actual = [dict(r._mapping) for r in conn.execute(select(t).order_by(t.c.id))]
        if len(actual) != len(expected):
            problems.append(f"{t.name}: expected {len(expected)} rows, found {len(actual)}")
            continue
        if fingerprint(actual) != fingerprint(expected):
            problems.append(f"{t.name}: row contents differ after copy")
    # ownership + relationships inside the target
    for name in ("products", "shopping_items", "purchases", "notifications"):
        n = conn.execute(text(
            f"SELECT COUNT(*) FROM {name} x WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = x.user_id)"
        )).scalar_one()
        if n:
            problems.append(f"{name}: {n} rows do not belong to an existing user")
    n = conn.execute(text(
        "SELECT COUNT(*) FROM shopping_items s WHERE s.product_id IS NOT NULL "
        "AND NOT EXISTS (SELECT 1 FROM products p WHERE p.id = s.product_id)"
    )).scalar_one()
    if n:
        problems.append(f"shopping_items: {n} rows point to a missing product")
    # a shopping item must belong to the same user as its product
    n = conn.execute(text(
        "SELECT COUNT(*) FROM shopping_items s JOIN products p ON p.id = s.product_id WHERE p.user_id <> s.user_id"
    )).scalar_one()
    if n:
        problems.append(f"shopping_items: {n} rows are linked to another user's product")
    return problems


def per_user_counts(conn) -> dict:
    out = {}
    for name in ("products", "shopping_items", "purchases", "notifications"):
        out[name] = {
            int(uid): int(c)
            for uid, c in conn.execute(text(f"SELECT user_id, COUNT(*) FROM {name} GROUP BY user_id ORDER BY user_id"))
        }
    return out


def require_empty_postgres_target(engine, tables, allow_sqlite=False):
    if engine.dialect.name != "postgresql" and not allow_sqlite:
        fail("DATABASE_URL must point to PostgreSQL for this command (it currently does not).")
    with engine.connect() as conn:
        existing = set(conn.execute(text(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()"
            if conn.dialect.name == "postgresql"
            else "SELECT name FROM sqlite_master WHERE type='table'"
        )).scalars())
        missing = [t.name for t in tables if t.name not in existing]
        if missing:
            fail("The target database has no tables yet. Create them first with:  alembic upgrade head\n"
                 f"        (missing: {', '.join(missing)})")
        non_empty = {k: v for k, v in table_counts(conn, tables).items() if v}
        if non_empty:
            fail("The target database is NOT empty, so nothing was copied (this tool never overwrites data).\n"
                 f"        Rows already there: {non_empty}")


def confirm(prompt: str, assume_yes: bool) -> None:
    if assume_yes:
        return
    if input(f"{prompt}\nType yes to continue: ").strip().lower() != "yes":
        fail("You did not type 'yes'. Nothing was changed.")


# ── commands ───────────────────────────────────────────────────────────────
def cmd_counts(_args):
    meta = load_app_metadata()
    engine, url = target_engine()
    tables = meta.sorted_tables
    say(f"Database: {describe(url)}")
    with engine.connect() as conn:
        for name, n in table_counts(conn, tables).items():
            say(f"  {name:<16} {n}")


def cmd_migrate(args):
    from app.core.config import DATABASE_URL

    if DATABASE_URL.startswith("sqlite"):
        fail("DATABASE_URL still points to SQLite. Set it to your PostgreSQL address first.")
    meta = load_app_metadata()
    tables = meta.sorted_tables
    src_path = Path(args.sqlite).expanduser()
    if not src_path.is_file():
        fail(f"Cannot find the SQLite file: {src_path}")

    say("=== SQLite -> PostgreSQL migration ===")
    say(f"Source (read-only): {src_path.resolve()}")
    engine, url = target_engine()
    say(f"Target            : {describe(url)}")
    require_empty_postgres_target(engine, tables)
    say("Target tables exist and are empty: OK\n")

    # 1. Read the source (read-only) and find problem rows.
    src = sqlite_readonly_engine(src_path)
    rows = {}
    with src.connect() as conn:
        for t in tables:
            try:
                rows[t.name] = [dict(r._mapping) for r in conn.execute(select(t).order_by(t.c.id))]
            except Exception as exc:  # noqa: BLE001
                fail(f"Could not read table '{t.name}' from the SQLite file ({type(exc).__name__}). "
                     "Start the old backend once so it can finish updating the file, then try again.")
    say("Rows found in SQLite: " + ", ".join(f"{k}={len(v)}" for k, v in rows.items()))

    user_ids = {u["id"] for u in rows["users"]}
    owned = ("products", "shopping_items", "purchases", "notifications")
    orphans = {n: [r for r in rows[n] if r["user_id"] not in user_ids] for n in owned}
    orphan_total = sum(len(v) for v in orphans.values())
    if orphan_total:
        say("\nRows with NO valid owner (old data from before accounts existed; the app never shows them):")
        for n, v in orphans.items():
            if v:
                say(f"  {n:<16} {len(v)}")

    policy = args.orphans
    if orphan_total and policy == "stop":
        fail("There are rows with no owner. Decide what to do with them and run again with one of:\n"
             "          --orphans skip         (leave them out; they stay safe in the SQLite file and in the backup)\n"
             "          --orphans assign:ID    (give them all to the user with that ID)")
    if orphan_total and policy.startswith("assign:"):
        owner = int(policy.split(":", 1)[1])
        if owner not in user_ids:
            fail(f"--orphans assign:{owner}: there is no user with id {owner}.")
        for n in owned:
            for r in orphans[n]:
                r["user_id"] = owner
        say(f"\nPolicy: {orphan_total} ownerless rows will be given to user {owner}.")
    elif orphan_total:
        for n in owned:
            rows[n] = [r for r in rows[n] if r["user_id"] in user_ids]
        say(f"\nPolicy: {orphan_total} ownerless rows are LEFT OUT of PostgreSQL (kept in the SQLite file and backup).")

    kept_products = {p["id"] for p in rows["products"]}
    relinked = 0
    for s in rows["shopping_items"]:
        if s["product_id"] is not None and s["product_id"] not in kept_products:
            s["product_id"] = None
            relinked += 1
    if relinked:
        say(f"{relinked} shopping item(s) pointed to a product that is not being copied; their product link is cleared.")

    expected_counts = {k: len(v) for k, v in rows.items()}
    say("\nWill copy: " + ", ".join(f"{k}={v}" for k, v in expected_counts.items()))

    # 2. Safety copies BEFORE touching the target.
    BACKUP_DIR.mkdir(exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    safety_copy = BACKUP_DIR / f"sqlite_before_migration_{stamp}.db"
    shutil.copy2(src_path, safety_copy)
    say(f"\nSafety copy of your SQLite file: {safety_copy}")
    if orphan_total:
        orphan_file = BACKUP_DIR / f"ownerless_rows_{stamp}.json"
        orphan_file.write_text(json.dumps(
            {n: [{k: normalize(v) for k, v in r.items()} for r in v] for n, v in orphans.items()},
            indent=2, default=str), encoding="utf-8")
        say(f"Ownerless rows exported to:     {orphan_file}")

    if not args.dry_run:
        confirm(f"\nThis will COPY the data into {describe(url)}. Your SQLite file will not be changed.", args.yes)
    else:
        say("\nDRY RUN: everything is checked, then undone. Nothing will be kept in PostgreSQL.")

    # 3. Copy + verify inside ONE transaction.
    conn = engine.connect()
    trans = conn.begin()
    try:
        insert_all(conn, tables, rows)
        problems = verify_copy(conn, tables, rows)
        counts_now = table_counts(conn, tables)
        if counts_now != expected_counts:
            problems.append(f"row counts differ: expected {expected_counts}, got {counts_now}")
        if problems:
            raise RuntimeError("; ".join(problems))
        say("Verification inside the transaction: row counts, every row's contents, owners and links: ALL MATCH")
        if args.dry_run:
            trans.rollback()
            say("\nDRY RUN FINISHED: everything would work. PostgreSQL was left empty.")
            conn.close()
            return
        trans.commit()
    except Exception as exc:  # noqa: BLE001
        trans.rollback()
        conn.close()
        fail(f"Verification failed, so NOTHING was saved to PostgreSQL. Reason: {exc}")
    conn.close()

    # 4. Re-check from a brand-new connection.
    with engine.connect() as check:
        after = table_counts(check, tables)
        owners = per_user_counts(check)
    say("\nAfter commit (fresh connection): " + ", ".join(f"{k}={v}" for k, v in after.items()))
    say("Rows per user: " + json.dumps(owners))
    say("\nMIGRATION COMPLETE. Your SQLite file and its safety copy were not modified.")


def cmd_backup(args):
    meta = load_app_metadata()
    engine, url = target_engine()
    tables = meta.sorted_tables
    BACKUP_DIR.mkdir(exist_ok=True)
    out = Path(args.out) if args.out else BACKUP_DIR / f"backup_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json.gz"
    data = {}
    with engine.connect() as conn:
        for t in tables:
            data[t.name] = [{k: normalize(v) for k, v in dict(r._mapping).items()}
                            for r in conn.execute(select(t).order_by(t.c.id))]
        try:
            version = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        except Exception:  # noqa: BLE001
            version = None
    payload = {
        "format": "smart-inventory-db-backup", "version": 1,
        "created_at": datetime.now(timezone.utc).isoformat(), "alembic_version": version,
        "counts": {k: len(v) for k, v in data.items()}, "tables": data,
    }
    with gzip.open(out, "wt", encoding="utf-8") as f:
        json.dump(payload, f)
    if os.name != "nt":
        os.chmod(out, 0o600)
    say(f"Backup of {describe(url)}\n  saved to: {out}\n  rows: {payload['counts']}")
    say("  This file contains password hashes and personal data. Keep it private; never upload it anywhere public.")


def _parse_for_column(col, value):
    if value is None:
        return None
    pt = col.type.python_type
    if pt is datetime:
        return datetime.fromisoformat(value)
    if pt is date:
        return date.fromisoformat(value)
    return value


def cmd_restore(args):
    meta = load_app_metadata()
    tables = meta.sorted_tables
    path = Path(args.file)
    if not path.is_file():
        fail(f"Cannot find the backup file: {path}")
    with gzip.open(path, "rt", encoding="utf-8") as f:
        payload = json.load(f)
    if payload.get("format") != "smart-inventory-db-backup":
        fail("This is not a Smart Inventory database backup file.")
    engine, url = target_engine()
    say(f"Restoring {path.name} into {describe(url)}")
    require_empty_postgres_target(engine, tables, allow_sqlite=True)
    rows = {
        t.name: [{c.name: _parse_for_column(c, r.get(c.name)) for c in t.columns}
                 for r in payload["tables"].get(t.name, [])]
        for t in tables
    }
    confirm(f"This will add {sum(len(v) for v in rows.values())} rows to the (empty) target database.", args.yes)
    with engine.begin() as conn:
        insert_all(conn, tables, rows)
        problems = verify_copy(conn, tables, rows)
        if problems:
            raise SystemExit("Verification failed, nothing restored: " + "; ".join(problems))
    say("RESTORE COMPLETE and verified: " + ", ".join(f"{k}={len(v)}" for k, v in rows.items()))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("counts", help="show how many rows each table has").set_defaults(fn=cmd_counts)
    m = sub.add_parser("migrate", help="copy a SQLite database into the (empty) PostgreSQL database")
    m.add_argument("--sqlite", required=True, help="path to inventory.db")
    m.add_argument("--orphans", default="stop", help="stop (default) | skip | assign:USER_ID")
    m.add_argument("--dry-run", action="store_true", help="check everything, then undo it")
    m.add_argument("--yes", action="store_true", help="do not ask for confirmation")
    m.set_defaults(fn=cmd_migrate)
    b = sub.add_parser("backup", help="save the whole database to a compressed JSON file")
    b.add_argument("--out", help="file to write (default: backups/backup_<time>.json.gz)")
    b.set_defaults(fn=cmd_backup)
    r = sub.add_parser("restore", help="load a backup file into an EMPTY database")
    r.add_argument("--file", required=True)
    r.add_argument("--yes", action="store_true")
    r.set_defaults(fn=cmd_restore)
    args = parser.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
