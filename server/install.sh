#!/bin/sh
# Installs OpenTB on a server with systemd and Docker, from the images
# published on GitHub (ghcr.io): sudo ./install.sh (from this folder of the
# repository). Everything goes into /srv/opentb, except the systemd units,
# which go into /etc/systemd/system. Running it again updates these files
# and keeps the settings (opentb.env), owner files (local-data) and the
# database.
set -e
here=$(cd "$(dirname "$0")" && pwd)
home=/srv/opentb
units=/etc/systemd/system

[ "$(id -u)" = 0 ] || { echo "run it as root: sudo $0" >&2; exit 1; }
command -v docker >/dev/null && docker compose version >/dev/null 2>&1 \
  || { echo "needs Docker with the Compose plugin (see the README)" >&2; exit 1; }
if command -v rpm >/dev/null && rpm -q opentb >/dev/null 2>&1; then
  echo "the opentb RPM package is installed: remove it first (see the README)" >&2; exit 1
fi

mkdir -p "$home/scripts" "$home/local-data"
# Text files with Linux line endings, whatever the checkout has (\015 is the
# carriage return)
lf() { tr -d '\015' < "$1" > "$2"; }
lf "$here/docker-compose.yml" "$home/docker-compose.yml"
for s in wait-dns check-dns update; do
  lf "$here/scripts/$s" "$home/scripts/$s"
  chmod 0755 "$home/scripts/$s"
done
for u in opentb.service opentb-update.service opentb-update.timer; do
  lf "$here/$u" "$units/$u"
  chmod 0644 "$units/$u"
done

# Settings: kept if there; else the ones the old RPM package left behind;
# else a new file from the example, with its own database password.
if [ ! -f "$home/opentb.env" ]; then
  if [ -f "$home/opentb.env.rpmsave" ]; then
    mv "$home/opentb.env.rpmsave" "$home/opentb.env"
    echo "kept the settings the opentb package left (opentb.env.rpmsave)"
  else
    lf "$here/../.env.example" "$home/opentb.env"
    pw=$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')
    sed -i "s/^POSTGRES_PASSWORD=change-me$/POSTGRES_PASSWORD=$pw/" "$home/opentb.env"
    echo "new settings file: $home/opentb.env"
  fi
fi
chmod 0600 "$home/opentb.env"
# The backend container runs as uid 1000 (node) and writes the owner files
chown -R 1000:1000 "$home/local-data"

systemctl daemon-reload
systemctl enable --now opentb-update.timer >/dev/null
echo "installed in $home; nightly update check on (opentb-update.timer)"
if systemctl is-active -q opentb; then
  echo "restart OpenTB to use the new files: sudo systemctl restart opentb"
else
  echo "next: check $home/opentb.env (info.stb keys, ports, push keys), then"
  echo "      sudo systemctl enable --now opentb"
fi
