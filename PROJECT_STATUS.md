# Smart Inventory - Project Status after Stages 5 + 6

Last updated: 16 December 2026. Environment where I worked: a Linux sandbox with a real PostgreSQL 16 server, a copy of the SQLite database from the ZIP you uploaded earlier, and headless Chromium. I could **not** reach your accounts, so nothing is deployed yet.

## 1. Completed (and how it was checked)

| Area | What was done |
|---|---|
| Secrets | `SECRET_KEY` is read from the environment. No key in source code. Production refuses to start without a key of 32+ characters. Local development creates its own private key file (git-ignored). |
| Password reset | `/forgot-password` and `/reset-password` return 503 "not available yet". No tokens are ever created or returned. (No e-mail service and no reset page exist.) |
| CORS | Only the websites in `CORS_ORIGINS` are allowed; `*` is rejected at startup; credentials are not used (login is an `Authorization` header). |
| Login tokens | Expiry mandatory (7 days), only HS256, token tied to the current password (changing it signs out other devices), non-numeric/unknown/forged/`alg:none` tokens rejected. Library changed from python-jose to PyJWT. |
| Brute force | Login: 8 wrong attempts per 10 min per address+email -> 429. Sign-ups: 20 per hour per address. (In-memory, one server.) |
| Input limits | Request size cap 8 MB; restore max 20,000 rows per list; profile picture must be a PNG/JPEG/GIF/WebP data-URL up to ~1 MB; product field lengths; passwords max 72 bytes. |
| Errors/logging | Generic 500 message; validation errors no longer echo submitted values; SQL parameters hidden in error text; only error type + route are logged. Verified: logs contained no passwords/tokens/secrets. |
| Docs/debug | `/docs`, `/redoc`, `/openapi.json` are off in production. |
| Headers | `Cache-Control: no-store` on all private `/api` responses, `nosniff`, frame/referrer protections. |
| Bug fixed | Deleting an account that had data crashed (500). Found by the new tests; fixed with proper delete cascades. |
| Database | PostgreSQL support via SQLAlchemy + psycopg 3, connection pooling with pre-ping (for Neon sleep). Alembic baseline migration `0001` (round-trip upgrade/downgrade tested; no drift vs. models). SQLite-only code now only runs for the local SQLite file. Boolean default `0` fixed for PostgreSQL. |
| Data tools | `backend/scripts/db_tools.py`: `migrate`, `backup`, `restore`, `counts` (read-only source, safety copy, empty-target rule, one transaction, row-by-row verification, dry-run). |
| Frontend | One API setting (`VITE_API_URL`; `/api` proxy in development). `npm run build:deploy` refuses to build without an `https://` API address. No hardcoded local address in app code. Forgot-password message fixed. Password change swaps in the new token. `_headers` file for Cloudflare. |
| Dependencies | Production requirements: **no known vulnerabilities** (pip-audit; the old list had python-jose, python-multipart, ecdsa findings). python-multipart removed (unused). |

## 2. Files

**Created**
- `backend/app/core/ratelimit.py`
- `backend/alembic.ini`, `backend/alembic/env.py`, `backend/alembic/script.py.mako`, `backend/alembic/versions/0001_initial_schema.py`
- `backend/scripts/db_tools.py`
- `backend/tests/conftest.py`, `backend/tests/test_security_and_isolation.py`
- `backend/requirements-dev.txt`, `backend/Dockerfile`, `backend/.dockerignore`, `backend/.env.example`
- `frontend/.env.example`, `frontend/public/_headers`
- `render.yaml`, `DEPLOYMENT_GUIDE.md`, `PROJECT_STATUS.md`

**Modified**
- `backend/app/main.py`, `backend/app/database.py`
- `backend/app/core/config.py`, `core/deps.py`, `core/security.py`
- `backend/app/models/product.py`, `purchase.py`, `shopping_item.py`, `notification.py`
- `backend/app/routes/auth.py`, `routes/backup.py`
- `backend/app/schemas/user.py`, `schemas/product.py`
- `backend/requirements.txt`
- `frontend/package.json` (one new script), `frontend/vite.config.ts`
- `frontend/src/services/api.ts`, `src/context/AuthContext.tsx`, `src/pages/Auth.tsx`
- `.gitignore`

Not changed: all database models/columns, all API routes and their URLs, the UI, colours, logo, dark/light themes, the service worker, the manifest.

## 3. Providers chosen

- Database: **Neon** PostgreSQL (free plan), Singapore region.
- Backend: **Render** free web service, Docker, Singapore region.
- Frontend: **Cloudflare Pages** (Direct Upload).
Reasons, limits and costs: see `DEPLOYMENT_GUIDE.md`.

## 4. Environment variable names (never put values in files)

Backend (set on Render): `ENVIRONMENT`, `SECRET_KEY`, `DATABASE_URL`, `CORS_ORIGINS`; optional `ACCESS_TOKEN_EXPIRE_MINUTES`, `MAX_REQUEST_BYTES`; `PORT` is provided by the host.
Frontend (build time, file `frontend/.env.deploy`): `VITE_API_URL`.

## 5. Deployment URLs

None yet. You create them by following `DEPLOYMENT_GUIDE.md`.

## 6. Tests I ran (all in my sandbox, not on your deployment)

| Test | Result |
|---|---|
| 17 automated security + isolation tests on SQLite | 17 passed |
| The same 17 tests on a real PostgreSQL 16 | 17 passed |
| Same tests in a brand-new environment built only from `requirements-dev.txt` | 17 passed |
| `pip-audit` on production requirements | No known vulnerabilities |
| Alembic: upgrade, `check` (no drift), downgrade, upgrade again | OK |
| Migration of a COPY of your older SQLite file into empty PostgreSQL: dry run, real run, policies `stop` / `skip` / `assign:1`, refusal on non-empty target, sequences continue after highest id, password hashes identical, source file checksum unchanged | OK |
| Backup -> restore into an empty database (with verification) | OK |
| Real production-mode server (Docker start command, minus Docker) on PostgreSQL: health, DB health, docs hidden, CORS allowed/denied, headers, register/CRUD, forgot-password, logs without secrets | OK |
| Browser end-to-end on the built app + that real backend + PostgreSQL: sign-in gate, real registration, refresh keeps session, product -> shopping list rule, service worker, cache has no `/api` data, offline notice, password change via Settings (new token, old token rejected), second user cannot see first user's data, forgot-password message | 15 of 15 passed |
| TypeScript check, normal build, `build:deploy` build (also: fails safely without https API URL) | OK |

## 7. NOT verified - you must test (see checklist in `DEPLOYMENT_GUIDE.md` Part 6)

- The real Neon, Render and Cloudflare setups (I have no access to them). In particular: the Dockerfile and `render.yaml` were written carefully but **never built** (no Docker here); `_headers` and SPA refresh behaviour on Cloudflare.
- The migration of **your actual, current** `inventory.db` (I only had the copy from the earlier ZIP; the tool prints the real numbers and checks them).
- Camera barcode scanning, invoice OCR and PDF receipts on the live HTTPS site and on your phone (OCR downloads language data from the internet; not tested here).
- Settings > Data backup download/restore through the UI on the live site (the API side is tested).
- PWA install and the update bar on the live HTTPS site.
- Windows-specific behaviour of the scripts (I tested on Linux; they avoid special characters).

## 8. Known limitations

- Password reset by e-mail is off. Until an e-mail service and a reset page are built, a forgotten password can only be fixed by the app owner (e.g. through the database).
- Render free sleeps (about 1 minute wake-up). Neon free has small storage and short restore history; make weekly backups.
- Login rate limit is per server process and resets on restart.
- Tokens cannot be revoked individually (only by changing the password); they expire after 7 days.
- A browser can only be offline-read-only: data needs the backend.
- No Content-Security-Policy yet (it needs careful testing with OCR/barcode libraries).
- 46 "ownerless" legacy rows in the older database copy (see Part 2): you must choose skip or assign.
- Old secret key remains in git history (harmless now, but keep the repo private until Task B).

## 9. Next steps for Task B (Stage 7: GitHub)

1. Finish Parts 1-6 of `DEPLOYMENT_GUIDE.md` and confirm the live site works.
2. Decide whether the repository becomes public. If yes: remove the old secret from history (or start a fresh history), add `README.md` with screenshots, licence, setup instructions, and check `git ls-files` once more.
3. Optionally switch Cloudflare Pages to GitHub auto-deploy (new project).


---
## Update 17 Dec 2026: password reset by e-mail

- Implemented: forgot-password e-mail via Brevo's HTTPS API, one-time 60-minute reset links (token after `#`), Choose-a-new-password page, rate limits, same answer for known/unknown e-mails, old sessions signed out after a reset. No database change.
- Tests: 25 automated tests pass on SQLite and PostgreSQL (8 new, with a stand-in e-mail provider); 15/15 browser checks of the full flow against a real backend and PostgreSQL (stand-in provider that records the message).
- NOT verified: delivery of a real e-mail through Brevo to a real inbox. Follow `EMAIL_SETUP.md` Step 4. The feature stays off until `BREVO_API_KEY`, `EMAIL_FROM_ADDRESS` and `FRONTEND_URL` are set on Render.
- New environment variable names (backend): `BREVO_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `FRONTEND_URL`, optional `PASSWORD_RESET_EXPIRE_MINUTES`.
- The "Password reset is off" limitation in section 8 above no longer applies once these are set.
