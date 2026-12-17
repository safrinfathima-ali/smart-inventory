"""Smart Inventory - safety check to run BEFORE the first upload to GitHub.

It only READS. It never changes, adds, commits, pushes or deletes anything,
and it never prints a secret value (only file name, line number and a short
fingerprint).

Run from the project folder (CMD):
    python tools\\pre_upload_check.py
Exit code 0 = no blocking problem found, 1 = something to fix first.
"""
import hashlib
import math
import os
import re
import subprocess
import sys

BLOCKERS = []
NOTES = []


def git(*args):
    r = subprocess.run(["git", *args], capture_output=True, text=True, errors="replace")
    return r.stdout


def ok(msg):
    print(f"  PASS  {msg}")


def bad(msg):
    BLOCKERS.append(msg)
    print(f"  FAIL  {msg}")


def info(msg):
    NOTES.append(msg)
    print(f"  NOTE  {msg}")


if git("rev-parse", "--is-inside-work-tree").strip() != "true":
    print("Run this from inside the Smart-Inventory-App folder (it must be a Git repository).")
    sys.exit(1)
os.chdir(git("rev-parse", "--show-toplevel").strip())

print("1. GIT SETUP")
print(f"  branch: {git('branch', '--show-current').strip() or '(none)'}   commits: {git('rev-list', '--all', '--count').strip()}")
remotes = git("remote", "-v").strip()
print("  remotes:", remotes if remotes else "none yet (nothing has ever been uploaded)")
for key in ("user.name", "user.email"):
    print(f"  git {key}: {'set' if git('config', '--get', key).strip() else 'NOT SET - set it before committing'}")

FORBIDDEN = re.compile(
    r"(\.(db|sqlite3?|pem|key|p12|pfx)$|(^|/)\.env($|\.)|(^|/)venv/|(^|/)\.venv/|node_modules/|(^|/)dist/|"
    r"__pycache__|\.pyc$|dev_secret|(^|/)backups/|\.db-(wal|shm|journal)$|\.json\.gz$|id_rsa)",
    re.I,
)
ALLOWED = re.compile(r"\.env\.example$", re.I)

print("\n2. FILES GIT WOULD UPLOAD (already tracked + new files that are not ignored)")
tracked = [p for p in git("ls-files").splitlines() if p]
addable = [p for p in git("ls-files", "-o", "--exclude-standard").splitlines() if p]
print(f"  tracked: {len(tracked)}   new and not ignored: {len(addable)}")
for label, files in (("tracked", tracked), ("new", addable)):
    hits = [p for p in files if FORBIDDEN.search(p) and not ALLOWED.search(p)]
    (bad if hits else ok)(f"no forbidden {label} files" if not hits else f"forbidden {label} files: {', '.join(hits[:8])}")
big = [p for p in tracked + addable if os.path.isfile(p) and os.path.getsize(p) > 5_000_000]
(bad if big else ok)("no file larger than 5 MB" if not big else f"files over 5 MB: {big}")

print("\n3. IGNORE RULES (paths must be ignored; they are tested whether or not the file exists)")
MUST_IGNORE = [
    ".env", "backend/.env", "frontend/.env.deploy", "backend/.dev_secret_key", "backend/inventory.db",
    "backend/inventory_backup_before_cleanup.db", "inventory.db", "backend/backups/backup_x.json.gz",
    "backend/venv/Scripts/activate.bat", "frontend/node_modules/x/index.js", "node_modules/x/index.js",
    "frontend/dist/index.html", "backend/app/__pycache__/x.pyc", "backend/x.sqlite3",
]
loose = [p for p in MUST_IGNORE if subprocess.run(["git", "check-ignore", "-q", p]).returncode != 0]
(bad if loose else ok)("every dangerous path is ignored" if not loose else f"NOT ignored: {loose}")
needed = ["backend/.env.example", "frontend/.env.example", "backend/Dockerfile", "backend/requirements.txt", "frontend/package.json"]
wrong = [p for p in needed if subprocess.run(["git", "check-ignore", "-q", p]).returncode == 0]
(bad if wrong else ok)("needed files are not ignored" if not wrong else f"wrongly ignored: {wrong}")

print("\n4. HISTORY: has any dangerous file EVER been committed?")
ever = sorted({p for p in git("log", "--all", "--name-only", "--format=").splitlines() if p})
hist_hits = [p for p in ever if FORBIDDEN.search(p) and not ALLOWED.search(p)]
junk_only = all(p.endswith(".pyc") or "__pycache__" in p for p in hist_hits)
if not hist_hits:
    ok(f"none of the {len(ever)} paths ever committed is a database, env, key, venv or cache file")
elif junk_only:
    info(f"only harmless Python cache files appear in old commits ({len(hist_hits)}); they hold no secrets")
else:
    bad(f"dangerous files exist in history: {', '.join(hist_hits[:8])}")

print("\n5. SECRETS: current files AND every old commit (values are never shown)")
PATTERNS = {
    "hard-coded secret key": re.compile(r"(?i)\b(secret[_-]?key|jwt[_-]?secret|signing[_-]?key)\b\s*[:=]\s*(?:os\.getenv\([^,)]*,\s*)?['\"]([^'\"\n]{6,})['\"]"),
    "password/token/api key written in code": re.compile(r"(?i)\b(password|passwd|token|api[_-]?key|apikey|client[_-]?secret)\b\s*[:=]\s*['\"]([^'\"\n]{8,})['\"]"),
    "database address containing a password": re.compile(r"(?i)\b(postgres(?:ql)?(?:\+\w+)?|mysql|mongodb(?:\+srv)?|redis)://[^\s:/@'\"]+:([^\s@'\"]{3,})@"),
    "cloud/API key": re.compile(r"AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[A-Za-z0-9-]{10,}"),
    "private key block": re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    "real login token (JWT)": re.compile(r"eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}"),
}
PLACEHOLDER = re.compile(r"(?i)^(password|user|your|pass|xxx|changeme|example|placeholder|secret)|YOUR|PASTE|USER:PASSWORD|example|placeholder|^\*+$")
TEXT = (".py", ".ts", ".tsx", ".js", ".jsx", ".json", ".md", ".txt", ".yaml", ".yml", ".toml", ".ini", ".html", ".css", ".env", ".example", ".cfg", ".sh", ".bat", ".mako", ".webmanifest", ".svg")


def scan(text):
    for name, rx in PATTERNS.items():
        for m in rx.finditer(text):
            value = m.group(m.lastindex) if m.lastindex else m.group(0)
            yield name, text[: m.start()].count("\n") + 1, value


def fp(value):
    return "sha256:" + hashlib.sha256(value.encode()).hexdigest()[:8]


findings = 0
for path in sorted(set(tracked + addable)):
    if not os.path.isfile(path) or not path.lower().endswith(TEXT) or path.endswith("package-lock.json"):
        continue
    for name, line, value in scan(open(path, errors="replace").read()):
        findings += 1
        if PLACEHOLDER.search(value) or "test" in path.lower():
            info(f"{path}:{line} looks like a placeholder/test value ({name}) - fine, but glance at it")
        else:
            bad(f"{path}:{line} {name} (value hidden, {fp(value)})")
hist = set()
for commit in git("rev-list", "--all").split():
    for path in git("ls-tree", "-r", "--name-only", commit).splitlines():
        if not path.lower().endswith(TEXT) or path.endswith("package-lock.json"):
            continue
        for name, line, value in scan(git("show", f"{commit}:{path}")):
            key = (path, name, fp(value))
            if key not in hist and not PLACEHOLDER.search(value):
                hist.add(key)
                bad(f"OLD COMMIT {commit[:7]} {path} contains {name} (value hidden, {fp(value)}). Remove it from history before uploading")
if not any("OLD COMMIT" in b for b in BLOCKERS):
    ok(f"no secret-looking text in any of the {git('rev-list', '--all', '--count').strip()} commits")
if not any(("hard-coded" in b or "password" in b or "database address" in b or "cloud" in b or "private key" in b or "token" in b) and "OLD COMMIT" not in b for b in BLOCKERS):
    ok("no secret-looking text in the files that would be uploaded")

print("\nRESULT")
if BLOCKERS:
    print(f"  STOP: {len(BLOCKERS)} problem(s) must be fixed before uploading. Nothing was changed by this script.")
    sys.exit(1)
print("  OK: no blocking problem found." + (f" ({len(NOTES)} harmless note(s) above.)" if NOTES else ""))
print("  Nothing was changed by this script. Review `git status` yourself before `git add .`.")
