#!/usr/bin/env bash
# Builds the OpenTB Android APKs in Docker (nothing to install but Docker).
#
#   android/build.sh /path/to/signing-folder      release APKs, signed
#   android/build.sh                              unsigned (testing only)
#
# The signing folder holds opentb-release.jks and keystore-password.txt
# (never in the repo). Results, in android/dist/:
#   OpenTB-<version>-arm64-v8a.apk     64-bit ARM phones (most phones)
#   OpenTB-<version>-armeabi-v7a.apk   32-bit ARM phones (older/cheaper ones)
#   OpenTB-<version>-x86_64-test.apk   emulators only, not released

set -euo pipefail
cd "$(dirname "$0")"
KEYS="${1:-}"
# The same version as the web app and the Docker images.
VERSION="$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' ../frontend/package.json | head -n1)"

docker build -q -f Dockerfile.build -t opentb-android-build . >/dev/null

here="$(pwd)"; command -v cygpath >/dev/null && here="$(cygpath -w "$here")"
args=(--rm -v "$here:/src" -v opentb-gradle-cache:/root/.gradle -e OPENTB_VERSION="$VERSION")
if [ -n "$KEYS" ]; then
  k="$(cd "$KEYS" && pwd)"; command -v cygpath >/dev/null && k="$(cygpath -w "$k")"
  args+=(-v "$k:/keys:ro" -e OPENTB_KEYSTORE=/keys/opentb-release.jks
         -e OPENTB_KEYSTORE_PASSWORD="$(cat "$KEYS/keystore-password.txt")")
fi

MSYS_NO_PATHCONV=1 docker run "${args[@]}" opentb-android-build \
  gradle --no-daemon -q :app:assembleArmv7Release :app:assembleArm64Release :app:assembleX86_64Release

mkdir -p dist
kind="$([ -n "$KEYS" ] && echo release || echo release-unsigned)"
pick() { ls app/build/outputs/apk/"$1"/release/*.apk | head -n1; }
cp "$(pick arm64)"  "dist/OpenTB-$VERSION-arm64-v8a.apk"
cp "$(pick armv7)"  "dist/OpenTB-$VERSION-armeabi-v7a.apk"
cp "$(pick x86_64)" "dist/OpenTB-$VERSION-x86_64-test.apk"
echo "Built ($kind):"; ls -l dist/
