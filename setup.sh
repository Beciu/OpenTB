#!/usr/bin/env bash
# OpenTB one-step setup.
#
#   ./setup.sh            asks a few questions, then sets everything up
#   ./setup.sh --yes      no questions: defaults, plus whatever is passed
#                         below or already in .env
#
# Options (each also works as an environment variable of the same name):
#   --port N              FRONTEND_PORT, where the app is served (default 8080)
#   --info-stb-id ID      INFO_STB_APP_ID   (info.stb.ro API credentials;
#   --info-stb-key KEY    INFO_STB_APP_KEY   without them live data is limited)
#   --sync on|off         AC_SYNC: share AC reports with other OpenTB servers
#                         over public Nostr relays (default on)
#   --email ADDRESS       contact for push notifications (VAPID_SUBJECT)
#   --behind-proxy        OpenTB sits behind another reverse proxy (nginx,
#                         Caddy…): TRUSTED_PROXY_HOPS=2
#   --auto-update         at every start-up, update OpenTB from the git remote
#                         it was cloned from before starting it
#                         (docker-compose.autoupdate.yml)
#   --no-start            only write .env, don't start the containers
#
# What it does:
#   1. checks Docker and Docker Compose are installed;
#   2. creates .env from .env.example, or keeps the existing one and only
#      fills what's missing;
#   3. picks a random database password (only for a fresh install: an
#      existing database keeps its password, or OpenTB couldn't log in);
#   4. generates the push-notification (VAPID) keys;
#   5. asks for the info.stb credentials, the port and AC sharing;
#   6. builds and starts OpenTB, waits until it answers, prints its address.
#
# Prefer doing it by hand? See "Manual setup" in README.md.

set -euo pipefail
cd "$(dirname "$0")"

YES=0; START=1
PORT="${FRONTEND_PORT:-}"; STB_ID="${INFO_STB_APP_ID:-}"; STB_KEY="${INFO_STB_APP_KEY:-}"
SYNC="${AC_SYNC:-}"; EMAIL="${VAPID_EMAIL:-}"; PROXY="${BEHIND_PROXY:-}"; AUTOUPDATE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --yes|-y) YES=1 ;;
    --no-start) START=0 ;;
    --port) PORT="$2"; shift ;;
    --info-stb-id) STB_ID="$2"; shift ;;
    --info-stb-key) STB_KEY="$2"; shift ;;
    --sync) SYNC="$2"; shift ;;
    --email) EMAIL="$2"; shift ;;
    --behind-proxy) PROXY=yes ;;
    --auto-update) AUTOUPDATE=1 ;;
    -h|--help) sed -n '2,33p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (see ./setup.sh --help)"; exit 1 ;;
  esac
  shift
done

say()  { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$*"; }
ask()  { # ask "question" default -> answer (default when --yes or empty)
  local q="$1" d="$2" a=""
  if [ "$YES" = 1 ] || [ ! -t 0 ]; then echo "$d"; return; fi
  read -r -p "$q [$d]: " a </dev/tty || true
  echo "${a:-$d}"
}
get_env() { grep -E "^$1=" .env 2>/dev/null | tail -n1 | cut -d= -f2- || true; }
set_env() { # set_env KEY VALUE: replace the KEY= line, or add it
  local tmp; tmp="$(mktemp)"
  awk -v k="$1" -v v="$2" 'BEGIN{done=0} $0 ~ "^"k"=" {print k"="v; done=1; next} {print} END{if(!done) print k"="v}' .env > "$tmp"
  cat "$tmp" > .env && rm -f "$tmp"
}

# 1. Docker
command -v docker >/dev/null 2>&1 || { echo "Docker isn't installed: https://docs.docker.com/get-docker/"; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Docker Compose v2 isn't available (docker compose …)."; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker is installed but not running (or needs sudo)."; exit 1; }
say "Docker found"

# 2. .env
NEW_ENV=0
if [ -f .env ]; then say "Keeping the existing .env, filling in only what's missing"
else cp .env.example .env; NEW_ENV=1; say "Created .env from .env.example"; fi

# 3. Database password, only while no database exists yet.
PROJECT="$(docker compose config 2>/dev/null | sed -n 's/^name: *//p' | head -n1)"
DB_EXISTS="$(docker volume ls -q --filter label=com.docker.compose.volume=opentb-pg-data --filter "label=com.docker.compose.project=${PROJECT}" | head -n1)"
CUR_PW="$(get_env POSTGRES_PASSWORD)"
if [ -z "$DB_EXISTS" ] && { [ -z "$CUR_PW" ] || [ "$CUR_PW" = "change-me" ]; }; then
  PW="$(openssl rand -hex 24 2>/dev/null || tr -dc 'a-f0-9' </dev/urandom | head -c 48)"
  set_env POSTGRES_PASSWORD "$PW"; say "Picked a random database password"
elif [ -n "$DB_EXISTS" ]; then
  say "A database already exists: keeping its password"
  [ "$NEW_ENV" = 1 ] && warn "This .env is new but the database isn't: put the database's old POSTGRES_PASSWORD back in .env, or OpenTB can't log in"
fi

# 4. Push-notification keys
if [ -z "$(get_env VAPID_PUBLIC_KEY)" ] || [ -z "$(get_env VAPID_PRIVATE_KEY)" ]; then
  say "Generating push-notification keys (one-off Node container)…"
  JSON="$(docker run --rm node:24-alpine npx --yes web-push generate-vapid-keys --json 2>/dev/null | tail -n1)"
  PUB="$(printf '%s' "$JSON" | sed -n 's/.*"publicKey":"\([^"]*\)".*/\1/p')"
  PRIV="$(printf '%s' "$JSON" | sed -n 's/.*"privateKey":"\([^"]*\)".*/\1/p')"
  if [ -n "$PUB" ] && [ -n "$PRIV" ]; then set_env VAPID_PUBLIC_KEY "$PUB"; set_env VAPID_PRIVATE_KEY "$PRIV"; say "Push keys generated"
  else warn "Couldn't generate push keys; notifications stay off until VAPID_* is set in .env"; fi
fi
CUR_SUBJ="$(get_env VAPID_SUBJECT)"
if [ -n "$EMAIL" ]; then set_env VAPID_SUBJECT "mailto:${EMAIL#mailto:}"
elif [ -z "$CUR_SUBJ" ] || [ "$CUR_SUBJ" = "mailto:you@example.org" ]; then
  E="$(ask "Contact e-mail for push notifications (only shown to push services)" "noreply@opentb.local")"
  set_env VAPID_SUBJECT "mailto:${E#mailto:}"
fi

# 5. info.stb credentials, port, AC sharing
[ -n "$STB_ID" ] || STB_ID="$(get_env INFO_STB_APP_ID)"
[ -n "$STB_KEY" ] || STB_KEY="$(get_env INFO_STB_APP_KEY)"
[ -n "$STB_ID" ] || STB_ID="$(ask "info.stb App-Id (Enter to skip)" "")"
[ -n "$STB_KEY" ] || STB_KEY="$(ask "info.stb App-Key (Enter to skip)" "")"
set_env INFO_STB_APP_ID "$STB_ID"; set_env INFO_STB_APP_KEY "$STB_KEY"
[ -n "$STB_ID" ] && [ -n "$STB_KEY" ] || warn "No info.stb credentials: live STB data will be limited (set INFO_STB_APP_ID/KEY in .env later)"

[ -n "$PORT" ] || PORT="$(ask "Port to serve OpenTB on" "$(get_env FRONTEND_PORT || true)")"
PORT="${PORT:-8080}"; set_env FRONTEND_PORT "$PORT"

if [ -z "$SYNC" ]; then
  CUR_SYNC="$(get_env AC_SYNC)"
  SYNC="$(ask "Share AC reports with other OpenTB servers over public Nostr relays? The relays see this server's IP (on/off)" "${CUR_SYNC:-on}")"
fi
case "$SYNC" in on|ON|yes|y|Y) SYNC=on ;; *) SYNC=off ;; esac
set_env AC_SYNC "$([ "$SYNC" = on ] && echo on || echo)"
if [ -z "$PROXY" ]; then
  CUR_HOPS="$(get_env TRUSTED_PROXY_HOPS)"
  PROXY="$(ask "Will OpenTB sit behind another reverse proxy, like nginx or Caddy? (yes/no)" "$([ "${CUR_HOPS:-1}" -ge 2 ] 2>/dev/null && echo yes || echo no)")"
fi
case "$PROXY" in yes|y|Y|YES) set_env TRUSTED_PROXY_HOPS 2 ;; *) set_env TRUSTED_PROXY_HOPS 1 ;; esac
say "Settings written to .env (port $PORT, AC sharing $SYNC, proxy hops $(get_env TRUSTED_PROXY_HOPS))"

# Optional: update from git at every start-up (docker-compose.autoupdate.yml).
if [ "$AUTOUPDATE" = 1 ]; then
  if [ ! -d .git ]; then warn "--auto-update needs a git clone of OpenTB (no .git folder here): skipped"
  else
    DGID="$(getent group docker 2>/dev/null | cut -d: -f3)"
    [ -n "$DGID" ] || DGID="$(stat -c %g /var/run/docker.sock 2>/dev/null || true)"
    if [ -z "$DGID" ]; then warn "Couldn't find the docker group: set DOCKER_GID in .env to turn auto-update on"
    else
      set_env COMPOSE_FILE docker-compose.yml:docker-compose.autoupdate.yml
      set_env OPENTB_DIR "$(pwd)"; set_env OPENTB_UID "$(id -u)"; set_env DOCKER_GID "$DGID"
      say "Auto-update on: OpenTB updates from $(git remote get-url origin 2>/dev/null) at every start-up"
    fi
  fi
fi

# Folder for the owner's files (AC reports by device). The backend runs as
# an unprivileged user, so it must be able to write here.
mkdir -p local-data && chmod a+rwx local-data 2>/dev/null || true

# 6. Start
if [ "$START" = 0 ]; then say "Done. Start it with: docker compose up -d --build"; exit 0; fi
say "Building and starting OpenTB (the first build takes a few minutes)…"
docker compose up -d --build
say "Waiting for OpenTB to answer (the first start loads the GTFS timetable)…"
for _ in $(seq 1 120); do
  if curl -fsS "http://localhost:${PORT}/api/v1/ac-reports/sharing" >/dev/null 2>&1; then
    LAN="$(hostname -I 2>/dev/null | awk '{print $1}')"
    say "OpenTB is running:"
    echo "    on this machine:   http://localhost:${PORT}"
    [ -n "${LAN:-}" ] && echo "    on your network:   http://${LAN}:${PORT}"
    echo "    from the internet: forward port ${PORT} on your router to this machine;"
    echo "                       installing the app, notifications and GPS need HTTPS."
    exit 0
  fi
  sleep 5
done
warn "OpenTB didn't answer within 10 minutes; check with: docker compose logs -f backend"
exit 1
