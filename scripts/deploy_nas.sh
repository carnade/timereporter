#!/usr/bin/env bash
#
# Copy the code to the NAS and (re)build + start it there. Run on the laptop.
#
#   ./scripts/deploy_nas.sh            deploy and start
#   ./scripts/deploy_nas.sh --check    only test SSH + docker on the NAS
#
# Needs REMOTE_HOST (e.g. admin@<nas-ip>) and optionally REMOTE_DIR in .env.
#
# The NAS data is never touched: data/, backups/ and .env are excluded from the copy, so
# the database on the NAS (REMOTE_DIR/data) stays exactly as it was.
#
# Streams a tar over plain ssh instead of scp: QTS has no SFTP subsystem by default and
# OpenSSH 9+ scp uses SFTP, so `scp` fails with "subsystem request failed on channel 0".
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

env_value() { [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- || true; }
REMOTE_HOST="${REMOTE_HOST:-$(env_value REMOTE_HOST)}"
REMOTE_DIR="${REMOTE_DIR:-$(env_value REMOTE_DIR)}"
REMOTE_DIR="${REMOTE_DIR:-/share/Container/timereport}"
[ -n "$REMOTE_HOST" ] || { echo "Set REMOTE_HOST in .env, e.g. REMOTE_HOST=admin@192.168.1.10" >&2; exit 1; }

# Non-interactive ssh on QTS doesn't load the profile, so docker (Container Station) isn't on PATH.
REMOTE_ENV='[ -f /etc/profile ] && . /etc/profile >/dev/null 2>&1; :'

echo "Checking $REMOTE_HOST ..."
ssh -o BatchMode=yes -o ConnectTimeout=10 "$REMOTE_HOST" "$REMOTE_ENV; docker compose version >/dev/null" \
  || { echo "SSH (key auth) or 'docker compose' v2 not available on $REMOTE_HOST. Try: ssh-copy-id $REMOTE_HOST" >&2; exit 1; }
echo "OK: SSH works and docker compose is available."
[ "${1-}" = "--check" ] && exit 0

echo "Copying code to $REMOTE_HOST:$REMOTE_DIR (data/ is not copied) ..."
# COPYFILE_DISABLE stops macOS tar adding ._* resource-fork files.
COPYFILE_DISABLE=1 tar czf - \
  --exclude=./data --exclude=./backups --exclude=./.env --exclude=./.git --exclude=./.claude \
  --exclude=node_modules --exclude=.venv --exclude=__pycache__ --exclude=.DS_Store \
  --exclude=./frontend/dist --exclude=./backend/static --exclude=./backend/data \
  . | ssh "$REMOTE_HOST" "mkdir -p '$REMOTE_DIR' && tar xzf - -C '$REMOTE_DIR'"

echo "Building and starting on the NAS (first build can take several minutes) ..."
ssh "$REMOTE_HOST" "$REMOTE_ENV; cd '$REMOTE_DIR' && mkdir -p data && docker compose up -d --build && docker compose ps"
echo "Done. Open http://${REMOTE_HOST#*@}:$(env_value WEB_PORT | grep . || echo 6101)"
