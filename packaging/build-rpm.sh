#!/usr/bin/env bash
# Builds the OpenTB RPM for Rocky Linux / RHEL 9 (x86_64):
#   packaging/build-rpm.sh [release]      release defaults to 1
# Needs Docker. Builds the backend and frontend images, saves them into
# the package and runs rpmbuild in a Rocky Linux 9 container. The RPM lands
# in packaging/dist/.
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1   # Git Bash on Windows: leave container paths alone

VERSION=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' frontend/package.json | head -1)
RELEASE="${1:-1}"
TAG="$VERSION-$RELEASE"
SRC=packaging/build/SOURCES
mkdir -p "$SRC" packaging/dist

echo "==> building images $TAG"
docker compose -f docker-compose.yml build backend frontend
docker tag opentb-backend:latest "opentb-backend:$TAG"
docker tag opentb-frontend:latest "opentb-frontend:$TAG"
docker save -o "$SRC/images.tar" "opentb-backend:$TAG" "opentb-frontend:$TAG"

# Text files go in with Linux line endings, whatever the checkout has.
# \015 is the carriage return, written as octal: Git Bash drops a literal
# one from the script before running it.
lf() { tr -d '\015' < "$1"; }
lf packaging/docker-compose.yml | sed "s/@VERSION@/$TAG/g" > "$SRC/docker-compose.yml"
lf packaging/libexec/load-images | sed "s/@VERSION@/$TAG/g" > "$SRC/load-images"
for f in packaging/libexec/wait-dns packaging/libexec/check-dns packaging/opentb.service LICENSE; do
  lf "$f" > "$SRC/$(basename "$f")"
done
lf .env.example > "$SRC/opentb.env"
if grep -q $'\r' "$SRC"/opentb.env "$SRC"/docker-compose.yml "$SRC"/opentb.service; then
  echo "carriage returns left in the package's text files" >&2; exit 1
fi

echo "==> rpmbuild"
ROOT=$(pwd -W 2>/dev/null || pwd)
docker run --rm -v "$ROOT/packaging:/pkg" rockylinux:9 bash -c "
  set -e
  dnf -q -y install rpm-build systemd-rpm-macros >/dev/null
  rpmbuild -bb --quiet --define '_topdir /pkg/build' \
    --define 'opentb_version $VERSION' --define 'opentb_release $RELEASE' \
    --define '_binary_payload w9.zstdio' /pkg/opentb.spec
  cp /pkg/build/RPMS/x86_64/opentb-$TAG.el9.x86_64.rpm /pkg/dist/
"
ls -lh "packaging/dist/opentb-$TAG.el9.x86_64.rpm"
