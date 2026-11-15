#!/usr/bin/env bash
#
# Back up the time report database.
#
#   ./scripts/backup.sh              write data/backups/timereport-<timestamp>.db
#   KEEP=30 ./scripts/backup.sh      keep the 30 newest (default 14)
#
# Uses SQLite's online backup inside the running container, so it is safe while people
# are reporting time (a plain `cp` of a database being written can produce a broken copy).
# The result is checked with PRAGMA integrity_check before it is kept.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
# QNAP: a non-login shell may not have Container Station's docker on PATH.
if ! command -v docker >/dev/null 2>&1 && [ -f /etc/profile ]; then set +u; . /etc/profile >/dev/null 2>&1 || true; set -u; fi

KEEP="${KEEP:-14}"
STAMP="$(date +%Y-%m-%d_%H%M%S)"
NAME="timereport-${STAMP}.db"

docker compose ps --status running --services 2>/dev/null | grep -qx timereport \
  || { echo "The timereport container is not running – start it first: docker compose up -d" >&2; exit 1; }

docker compose exec -T timereport python - "$NAME" <<'PY'
import os, sqlite3, sys
os.makedirs("/data/backups", exist_ok=True)
dst_path = f"/data/backups/{sys.argv[1]}"
tmp = dst_path + ".partial"
src = sqlite3.connect("/data/timereport.db")
dst = sqlite3.connect(tmp)
src.backup(dst)
src.close()
ok = dst.execute("PRAGMA integrity_check").fetchone()[0]
dst.close()
if ok != "ok":
    os.remove(tmp)
    sys.exit(f"integrity check failed: {ok} – backup discarded")
os.replace(tmp, dst_path)
PY

echo "Wrote data/backups/${NAME} ($(du -h "data/backups/${NAME}" | cut -f1))"

pruned=0
while IFS= read -r stale; do
  [ -n "$stale" ] || continue
  rm -f "$stale"; pruned=$((pruned + 1))
done < <(ls -1t data/backups/timereport-*.db 2>/dev/null | tail -n +$((KEEP + 1)) || true)
[ "$pruned" -gt 0 ] && echo "Pruned ${pruned} old backup(s), keeping the newest ${KEEP}."
echo "Restore: docker compose down && cp data/backups/${NAME} data/timereport.db && docker compose up -d"
