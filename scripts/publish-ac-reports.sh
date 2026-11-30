#!/usr/bin/env bash
# Publishes this server's weekly files to a GitHub repository:
#   ac-reports/2026-W41.csv            the week's AC reports
#   fleet/2026-W41.xlsx + .csv         the whole STB fleet that week
#
#   scripts/publish-ac-reports.sh /path/to/checkout [folder-in-repo]
#
# /path/to/checkout is a git clone of the repository that holds the data
# (with push access set up: an SSH deploy key or a token). The files the
# backend writes under local-data/exports/ are copied into the checkout
# (under folder-in-repo, if given), committed and pushed.
#
# Never overwrites: a file already in the repository is skipped, so a
# published week can't change and new weeks only ever add files.
#
# To run it every Monday at 01:00, add to the server's crontab (crontab -e):
#   0 1 * * 1  /path/to/OpenTB/scripts/publish-ac-reports.sh /path/to/checkout >> /var/log/opentb-publish.log 2>&1

set -euo pipefail
cd "$(dirname "$0")/.."

REPO="${1:?usage: $0 /path/to/checkout [folder-in-repo]}"
PREFIX="${2:-}"
SRC="local-data/exports"

[ -d "$REPO/.git" ] || { echo "Not a git checkout: $REPO"; exit 1; }
[ -d "$SRC" ] || { echo "No exports yet ($SRC): the backend writes them once a week is over."; exit 0; }

git -C "$REPO" pull --ff-only --quiet
added=()
for dir in "$SRC"/*/; do
  kind="$(basename "$dir")"                      # ac-reports, fleet
  dest_dir="$REPO/${PREFIX:+$PREFIX/}$kind"
  mkdir -p "$dest_dir"
  for f in "$dir"*; do
    [ -f "$f" ] || continue
    case "$f" in *.tmp) continue ;; esac            # a file still being written
    dest="$dest_dir/$(basename "$f")"
    [ -e "$dest" ] && continue                   # already published: never overwrite
    cp "$f" "$dest"
    added+=("$kind/$(basename "$f")")
  done
done

if [ ${#added[@]} -eq 0 ]; then echo "Nothing new to publish."; exit 0; fi
git -C "$REPO" add -A "${PREFIX:-.}"
git -C "$REPO" commit --quiet -m "Weekly data: ${added[*]}"
git -C "$REPO" push --quiet
echo "Published: ${added[*]}"
