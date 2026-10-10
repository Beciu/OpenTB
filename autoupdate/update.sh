#!/bin/sh
# OpenTB start-up updater (docker-compose.autoupdate.yml). Docker starts it
# at boot; it checks the git remote this copy was cloned from for a newer
# OpenTB, updates and rebuilds if there is one, and only then starts the
# backend and frontend. If the remote can't be reached, or this copy has
# local changes, it starts the version already there. It never deletes
# anything: a fast-forward only ever adds commits.

cd "${OPENTB_DIR:?}" || exit 1
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
branch=$(git rev-parse --abbrev-ref HEAD)

updated=0
fetched=0
# The network may not be up yet right after boot: try for about 2 minutes.
for i in $(seq 1 12); do
  if timeout 60 git fetch --quiet origin "$branch"; then fetched=1; break; fi
  log "can't reach the git remote yet (try $i/12)"
  sleep 10
done

if [ "$fetched" = 1 ]; then
  here=$(git rev-parse HEAD)
  there=$(git rev-parse "origin/$branch")
  if [ "$here" = "$there" ]; then
    log "up to date ($(git rev-parse --short HEAD))"
  elif ! git merge-base --is-ancestor HEAD "origin/$branch"; then
    log "this copy has commits the remote doesn't: not updating"
  elif ! git diff --quiet || ! git diff --cached --quiet; then
    log "this copy has local edits: not updating"
  elif git merge --ff-only --quiet "origin/$branch"; then
    updated=1
    log "updated $(echo "$here" | cut -c1-7) -> $(git rev-parse --short HEAD)"
  else
    log "update failed: starting the current version"
  fi
else
  log "could not reach the git remote: starting the current version"
fi

if [ "$updated" = 1 ]; then
  log "rebuilding and starting"
  docker compose up -d --build db backend frontend || { log "rebuild failed: starting the previous images"; docker compose up -d db backend frontend; }
else
  docker compose up -d db backend frontend
fi
log "OpenTB started"

# Stay running, so Docker starts this container (and the check) at the next boot.
while :; do sleep 86400; done
