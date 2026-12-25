# OpenTB

A self-hostable, real-time public-transport companion for Bucharest. Browse
trams, trolleybuses, buses and metro lines on a live map, see arrivals at any
stop, follow a line as it traces itself across the city, and check service
alerts — installable as a PWA, deployed with the two commands below.

OpenTB is an independent re-implementation inspired by **[NexTB][nextb]** by
[rocristoi][rocristoi]. The original was a React Native / Expo mobile app
for iOS & Android with a Node.js companion API; OpenTB is a web-first PWA
with a fresh TypeScript backend, designed to be deployed by anyone in
under a minute.

[nextb]: https://github.com/rocristoi/NexTB
[rocristoi]: https://github.com/rocristoi

## Deploy

On any machine with Docker (Linux, macOS, WSL or Git Bash):

```bash
git clone https://github.com/Beciu/OpenTB.git && cd OpenTB
./setup.sh
```

`setup.sh` asks a few questions (port, info.stb credentials, AC sharing),
then builds, starts and prints the address. More in
[Quick start](#quick-start-one-command) and [Manual setup](#manual-setup).

On a server with systemd, use the ready-made images instead, which update
themselves: see [Server (systemd, updates itself)](#server-systemd-updates-itself).


## Android app

**[⬇ Download the latest APK from Releases](https://github.com/Beciu/OpenTB-APK/releases/latest)**:
Android 8.0 or newer. On first start it asks for your OpenTB server's
address: the home-network one, the internet one, or both. It uses the
internet one whenever it answers and the home one only as a backup (no
internet, or a server not yet open to it); change them any time in
**Settings → About → Server address**. The app shows the server's
own OpenTB, so server updates reach it without a new APK.

The APKs are only in [OpenTB-APK](https://github.com/Beciu/OpenTB-APK/releases),
not in this repository's Releases: open the latest release there, scroll
down to **Assets** and tap the file for your phone (see below). The
Releases here describe each version and link back to it.

### Which APK do I need?

There are two, one per processor type. Most phones need **arm64-v8a**.

| File | For |
| --- | --- |
| `OpenTB-…-arm64-v8a.apk` | 64-bit phones: nearly every phone sold since 2017 |
| `OpenTB-…-armeabi-v7a.apk` | 32-bit phones: older or very cheap models, Android Go phones |

How to check your phone:

1. **Just try arm64-v8a first.** If the phone says *"App not installed"* or
   *"not compatible"*, install **armeabi-v7a** instead. Nothing breaks.
2. **Or look it up:** install a free system-info app such as *CPU-Z* or
   *Droid Hardware Info* and open its CPU/System tab. *arm64* or *aarch64*
   → **arm64-v8a**; *armv7* or *armeabi-v7a* → **armeabi-v7a**.

To install an APK, open the downloaded file on the phone and allow
"Install unknown apps" for your browser or file manager when asked. The app
runs on Mozilla's browser engine (GeckoView 157) built into it, so it looks
the same on every phone. Notifications work without Google services: the
app collects them from your server every 15 minutes and whenever it opens.
When there is a new version, a slim bar above the tabs offers it (also in
*Settings → App updates*). It updates without leaving the app: it
downloads the new version from your OpenTB server (put the release's APKs,
named as `android/build.sh` names them, in the server's `local-data/app/`
folder), or else from the GitHub release, with a progress bar over the page,
and Android installs it (on Android 12 and newer without asking, once the
app may install apps). Its home-screen icon follows *Settings → App
logo*. Building it yourself:
[`android/README.md`](android/README.md).

---

## Features

- **Live map** — every stop on the Bucharest/Ilfov network, clustered for
  performance (bus, tram and trolleybus stops are info.stb's own, from its
  per-line stop lists; GTFS only for the metro), dimmed OSM tiles for clarity. Tiles and stops load while
  you drag, not only once you let go. Filters for tram, bus, trolleybus,
  metro and ticket points; the locate button sits bottom right, under the
  thumb, and the ticket button bottom left.

  <img src="docs/screenshots/live-map.webp" alt="Live map" width="100%">

- **Stops coloured by what serves them** — tram red, trolleybus green, bus
  blue, regional bus purple (the line colours); a stop served by several has
  its outline split between them. Zoomed in, leave the map still for a
  moment and each such stop shows a badge per mode, which tucks back in as
  soon as you move; tap a badge to see only that mode at that stop. Metro
  stations show the Metrorex logo, ticket offices and machines a ticket
  (green office, red machine). Where a stop and a ticket point overlap,
  the stop is drawn on top.

  <img src="docs/screenshots/stop-colours.webp" alt="Stops coloured by what serves them" width="100%">

- **Stop search** — find any stop by name from the map. Forgiving about
  diacritics, abbreviations (`Bd.`, `Sos.`, `Pta`, `C.F.R.`) and typos, with
  a "did you mean" suggestion; a station with several stops lists them by
  street so you can pick your direction. Recent picks are remembered on the
  device.

  <img src="docs/screenshots/stop-search.webp" alt="Stop search" width="100%">

- **Stop arrivals** — tap a stop, see what's coming and how far away each
  vehicle is, with AC status, passenger count and an inline vehicle
  pictogram. Polls every 10 s while a stop is selected. Metro trains (from
  the timetable) show the six-car train in the line's colours: whole beside
  the map on wide screens, its front on phones. On phones the arrivals
  sheet drags down to its header or all the way up to fill the screen.
  The look-ahead window (Settings) runs past midnight into the next day's
  timetable: weekday, Saturday or Sunday (public holidays run Sunday's),
  as info.stb gave it on the last day of that kind.

  <img src="docs/screenshots/arrivals.webp" alt="Stop arrivals" width="100%">

- **Several stops at once** — for a change between lines: "Other stops
  here" opens the rest of a stop's station in one tap, nearest first, and
  "Add stop" any other stop tapped on the map. Up to 4 stops are listed one
  under the other, each with its own arrivals; the map shows the vehicles
  coming to each of them and zooms in or out to fit them all. The star saves the open stops as one favourite, which opens them all
  again.

  <img src="docs/screenshots/several-stops.webp" alt="Several stops open at once" width="100%">

- **Approaching-vehicle overlay** — when a stop is selected, live vehicles
  heading towards it are drawn on the map with their model photo and an
  orange polyline tracing back along each line. Configurable cap per
  line in Settings.

  <img src="docs/screenshots/approach.webp" alt="Approaching-vehicle overlay" width="100%">

- **Lines index** — every line, grouped by mode (metro / tram / trolleybus
  / bus), searchable by number, colour-coded with the actual STB palette.
  M5, which forks at Romancierilor, is one line: its two branches stay
  separate in the data (alerts and bells work per branch) but show as a
  single M5.

  <img src="docs/screenshots/lines.webp" alt="Lines index" width="100%">

- **Line detail** — animated route polyline, live vehicle markers refreshed
  every 10 s, tour ⇄ retour toggle, all stops along the route, contextual
  alerts filtered to that line. Tour/retour selection is preserved in the
  URL for deep linking. M5 shows its whole Y, with a choice of towards
  Eroilor 2, Valea Ialomiței or Râul Doamnei. Your position shows as a blue
  dot, and the locate button centres the map on you. The Timetable button
  shows today's departures at any stop of the line, by hour, with the next
  one counted down (info.stb's timetable; GTFS where info.stb has none). It
  opens at the line's stop nearest to you.

  <img src="docs/screenshots/line-detail.webp" alt="Line detail" width="100%">

- **Service alerts** — STB notifications with HTML rendering, line tags and
  timestamps, refreshed every 5 minutes.

  <img src="docs/screenshots/alerts.webp" alt="Service alerts" width="100%">

- **What's new** — after an update, a card lists what changed, once. In the
  Android app it waits until a new APK is installed.
  Devices opening OpenTB for the first time skip it.

- **Faulty AC list** — community-curated, instance-local list of vehicles
  with broken air-conditioning. Reports surface as red "No AC" badges
  across the rest of the app. The two counters (your device's reports and
  the whole server's) open the reports they count, for anyone using that
  server; device names never leave it. Reports count per device: one vote
  per vehicle, and per day at most 2 reports about one vehicle and 20 in
  all. The report page fills in the vehicle that was next to you, from the
  stop you were watching on the map or the line you were following. On cold
  days, when the day's typical temperature in Bucharest is below 18 °C, the
  AC tab becomes the Heating tab and the same reports cover the heating.

  <img src="docs/screenshots/ac.webp" alt="Report heating status" width="100%">

  Each counter opens its reports, newest first: the vehicle, its model, when
  it was reported, whether the AC worked, and the name of the device that
  sent it. On the server's list an admin can delete a report, or stop the
  device it came from reporting, for a while or for good.

  <img src="docs/screenshots/ac-reports.webp" alt="All heating reports on this server" width="100%">

- **Device names** — every device using OpenTB has a name, confirmed when
  the app first opens under a "mandatory for testing purposes" banner (the
  Android app offers the phone's own name, a browser what it runs on). The
  server knows each device by an id, not by its IP or its name: a random id
  in a browser, one made from Android's own id in the app (no browser or
  app can read a MAC address). Names stay in a file on that server.

- **Bug reports and feedback** — a box at the end of Settings sends a
  bug report or feedback to whoever runs the server, with the device's name.

- **Admin pages** — for the people who run the server, from anywhere, in
  the app or a browser: an Admin section in Settings with every bug report
  and feedback sent, and the info.stb limits (every time info.stb throttled
  the server, how many calls the token had made, and which devices the calls
  in the minute before came from, each marked APK or PWA). Admins
  sign in with a **passkey** (fingerprint, face or the phone's screen lock;
  no password), which works only on the server's own https address. A device
  without one (the home address over plain http, the Android app) asks to be
  approved: it shows a number, and the admin picks it on a device already
  signed in. Risky changes ask for the fingerprint again. While nobody runs
  the server, the backend prints a one-time setup code in its log
  (`docker compose logs backend`): enter it in *Settings → Admins* to become
  the owner. The owner invites other admins with a link that works once, for
  a day. Lost every device? `docker compose exec backend node
  dist/tools/adminCode.js` prints a new owner code.
  A reverse proxy in front of OpenTB must pass the Host header with its port
  (nginx: `proxy_set_header Host $http_host;`): browsers treat other apps on
  the same name at other ports as the same site, and the port tells them apart.

- **PWA** — installable to a phone home-screen or a desktop dock. Service
  worker caches the app shell and OSM tiles; live API responses are never
  cached.

  <img src="docs/screenshots/pwa.webp" alt="PWA" width="100%">

- **No tracking, no third-party CDNs** — everything ships from your own
  containers. The public API is open by default (no auth) for trivial
  self-hosting.

  <img src="docs/screenshots/privacy.webp" alt="No tracking, no third-party CDNs" width="100%">

## Architecture

```text
┌─────────────┐  /api/*   ┌─────────────┐  HTTPS   ┌──────────────────────┐
│  frontend   │  proxied  │   backend   │  ────►   │ info.stb.ro          │
│ React + PWA │  ────►    │ Hono + Node │          │ maps.mo-bi.ro        │
│ nginx       │           │             │          │ gtfs.tpbi.ro         │
│             │           │             │          │ api.open-meteo.com   │
└─────────────┘           └──────┬──────┘          └──────────────────────┘
   :8080                         │
                                 ▼
                          ┌─────────────┐
                          │  postgres   │
                          │  :18-alpine │
                          └─────────────┘
```

- **`frontend/`** — React 19 + Vite + TypeScript + Tailwind 4 + Leaflet.
  Built as a static bundle and served by `nginx:alpine`. Same-origin proxy
  forwards `/api/*` to the backend container.
- **`backend/`** — Hono on Node 24-alpine. Pulls live vehicles and
  schedules from info.stb, passenger-count enrichment from mo-bi.ro,
  static schedule and stop catalogue from gtfs.tpbi.ro, and service
  alerts from info.stb's notifications endpoint, and the map's hourly
  weather from Open-Meteo (one shared call every 15 minutes, so browsers
  never contact it). Persists GTFS, fleet
  data, AC reports and alerts to Postgres.
- **`db/`** (postgres:18-alpine) — single Postgres instance shared by the
  backend. Schema is managed by Drizzle migrations applied automatically at
  backend startup. Data lives in the `opentb-pg-data` Docker volume.
- **`docker-compose.yml`** — orchestrates all three services with sensible
  defaults.

### Updating fleet data

Three image-baked CSVs drive the per-vehicle classification + AC tracking.
All seeds are hash-gated: on every backend startup the CSV's SHA-256 is
compared to the last-applied hash recorded in `seed_meta`. If unchanged,
the seed short-circuits and writes nothing.

| File | What it holds | Authoring |
| --- | --- | --- |
| `backend/data/vehicles.csv` | Per-fleet-# rows (currently 505 trams) | Generated from `data/tramvaie.csv` via the converter script |
| `backend/data/ranges.csv` | ID-range rows (buses + trolleybuses) | OpenTB-maintained |
| `backend/data/modele.csv` | Per-model attributes (currently `has_ac`) | OpenTB-maintained |

The curated tramvaie.csv lives separately at `data/tramvaie.csv` in its
Romanian-column format. To pull in updates:

```bash
# Replace data/tramvaie.csv with the latest curated version, then:
python3 data/convert_tramvaie.py
docker compose build backend
docker compose up -d
```

`convert_tramvaie.py` translates the Romanian schema (`Nr parc`,
`Tip actual`, `Tip initial`, `Istoric`, …) into the unified English schema
with `transport_type=tram` added on every row, writing the result to
`backend/data/vehicles.csv`. The source may be saved as ANSI or UTF-8;
both are read correctly. The file is
committed to the repo so a fresh checkout doesn't require Python on the
build host. Running the script is only needed when upstream changes.

Edits to `ranges.csv` or `modele.csv` follow the same image-rebuild flow,
without the converter step.

### Vehicle sprites

The metro trains in the arrivals are in `frontend/public/metro/`
(`m1.png` … `m6.png`, one per line's colours), drawn for OpenTB, apart
from the sprites below so their 6-car length doesn't set the size of the
vehicle box. Vehicles whose fleet number we have no data for (the regional
operators' buses) show their line's class sprite.

Sprites live in `frontend/public/vehicles/`, filed by origin: `stb/` for
STB's pictograms (including one repainted from them) and `opentb/` for
art drawn for this project, with every file listed in
[`SOURCES.md`](frontend/public/vehicles/SOURCES.md). The folder does not
change the lookup, so a name must be unique across both (the build fails on
a duplicate). Sprites are named after the model
the API returns, lowercased with spaces turned into hyphens — model
`V3A-93 PPC` → `v3a-93-ppc.png`. A one-off livery for a single vehicle
appends its fleet number (`bucur-lf-401.gif`). Vehicles with no known
model fall back to their class sprite (`tram.gif`, `trolleybus.gif`,
`bus.gif`, STB's own drawings). Metro trains are drawn from `public/metro/` instead
(`m1.png`…`m6.png`, and `metro.png` for a line without its own colours),
since the metro has no live positions. Any image format works; dropping in a correctly
named file needs no code change, only a frontend rebuild.

The seeds are **CSV-authoritative**: every column the seed reads is
overwritten on each apply, and rows whose primary key is no longer present
in the CSV are deleted. Operator-managed tables (`no_ac_reports`, `alerts`)
are never touched.

## Server (systemd, updates itself)

The way to run OpenTB on a Linux server with systemd (Rocky Linux, RHEL,
Debian, Ubuntu…): the backend and frontend images come ready-made from
GitHub's registry (`ghcr.io/beciu/opentb-backend`, `-frontend`), so nothing
is built on the server, and the server updates itself. It needs Docker from
Docker's own repository. On Rocky Linux / RHEL 9, as in Docker's install
guide:

```bash
sudo dnf -y install dnf-plugins-core
sudo dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
sudo dnf -y install docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo systemctl enable --now docker
```

Then, from a copy of this repository:

```bash
sudo ./server/install.sh
sudoedit /srv/opentb/opentb.env      # info.stb keys, ports, push keys…
sudo systemctl enable --now opentb
```

Everything lives in `/srv/opentb`:

| What | Where |
|---|---|
| Settings (the `.env`) | `/srv/opentb/opentb.env`, never overwritten |
| Owner files (AC reports by device, APKs, feedback) | `/srv/opentb/local-data` |
| Compose file and start-up scripts | `/srv/opentb` |
| Database | Docker volume `opentb_opentb-pg-data` |
| Services and logs | `opentb.service`, `opentb-update.timer` (in `/etc/systemd/system`); `journalctl -u opentb`, `journalctl -u opentb-update` |

A new install gets its own database password. Running `install.sh` again
(from a newer copy) refreshes the Compose file, scripts and units and keeps
everything else.

**Updates.** Each release publishes new images (`.github/workflows/images.yml`).
Every night `opentb-update.timer` pulls them; if one is newer, it restarts
OpenTB on it and removes the image it replaced. OpenTB also pulls when it
starts, so a reboot brings it up to date too; without internet it starts the
images it has. Update right now: `sudo systemctl start opentb-update`.
To stay on one version, set `OPENTB_TAG=0.4.0` in `opentb.env`.

**The Android app.** Set `OPENTB_APK_REPO=owner/name` in `opentb.env` to a
public GitHub repository whose releases carry the APKs
(`OpenTB-<version>-<abi>.apk`): OpenTB's own are in `Beciu/OpenTB-APK`. The nightly check downloads new ones into
`local-data/app`, and phones update from there. Without it, copy the APKs
into `local-data/app` by hand.

**Starting after a reboot or power cut.** Docker brings containers back by
itself when the server starts, sometimes before the network is fully ready.
A container started then keeps the DNS settings the server had at that
moment. If they were incomplete (a VPN such as NetBird or Tailscale still
setting up DNS), OpenTB runs but shows no live data. The `opentb` service
waits for DNS, then stops and starts OpenTB's containers, and checks the
backend can look up info.stb. If it can't, systemd starts everything again.

**Moving from the 0.4.0 RPM package.** Removing the package keeps the
settings (as `opentb.env.rpmsave`, which `install.sh` takes back),
`local-data` and the database:

```bash
sudo dnf remove opentb
sudo ./server/install.sh
sudo systemctl enable --now opentb
sudo docker image rm opentb-backend:0.4.0-2 opentb-frontend:0.4.0-2
```

**Moving a git install** (the database volume carries over, because the
Compose project is still called `opentb`):

```bash
sudo ./server/install.sh
sudo cp /path/to/OpenTB/.env /srv/opentb/opentb.env
sudo cp -a /path/to/OpenTB/local-data/. /srv/opentb/local-data/
sudo systemctl enable --now opentb   # replaces the git install's containers
```

Leave out `COMPOSE_FILE` and the auto-update lines from the copied
`opentb.env`: this setup updates through `opentb-update.timer`. The git
folder can stay as it is.

## Quick start (one command)

```bash
git clone https://github.com/Beciu/OpenTB.git && cd OpenTB && ./setup.sh
```

`setup.sh` checks Docker, creates `.env`, picks a random database password
(fresh installs only), generates the push-notification keys, asks for the
info.stb credentials, the port and whether to share AC reports with other
OpenTB servers, then builds, starts and prints the address. Re-running it
keeps what is already set. No questions: `./setup.sh --yes --port 1111
--info-stb-id … --info-stb-key …` (`./setup.sh --help` lists the options).
It needs Bash (Linux, macOS, WSL or Git Bash).

### Updating

By hand: `git pull && docker compose up -d --build` (the database, `.env` and
`local-data` are kept).

Or let OpenTB update itself at every start-up: `./setup.sh --auto-update`
(or the four `.env` lines in `docker-compose.autoupdate.yml`). After that,
each time the server boots, a small `opentb-updater` container checks the git
remote this copy was cloned from, fast-forwards and rebuilds if there is
something new, and only then starts OpenTB. If the remote can't be reached,
or the copy has local edits, it starts the version already there; it never
deletes anything. Update right away with `docker restart opentb-updater`;
`docker logs opentb-updater` shows what it did.

## Manual setup

```bash
git clone <this-repo>
cd OpenTB
cp .env.example .env   # then edit: POSTGRES_PASSWORD, INFO_STB_APP_KEY,
                       # VAPID_* (npx web-push generate-vapid-keys), AC_SYNC
mkdir -p local-data && chmod a+rwx local-data   # the backend's own files (exports, report names)
docker compose up -d --build
```

- **Frontend**: <http://localhost:8080> (or `FRONTEND_PORT`)
- **Backend** (direct, from the same machine only): <http://localhost:3000/health>

The backend takes ~40 s on first boot — it applies the Drizzle schema,
downloads the GTFS dataset (~9 MB, refreshed daily at 03:00 by default),
seeds `vehicle_models` from `tramvaie.csv` and warms STB auth. Subsequent
boots are sub-second when the GTFS feed and CSV are unchanged.

## Other ways to run it

Docker Compose (above) is the main way and the one `setup.sh` and the
start-up updater use. OpenTB also runs on nerdctl (containerd) and on
Kubernetes (Helm), with the same `.env`.

### nerdctl (containerd)

nerdctl reads the same `docker-compose.yml`. It needs
[nerdctl-full](https://github.com/containerd/nerdctl/releases) (it brings
BuildKit and the CNI network plugins; rootless works too, after
`containerd-rootless-setuptool.sh install` and
`containerd-rootless-setuptool.sh install-buildkit`).

```bash
git clone https://github.com/Beciu/OpenTB.git && cd OpenTB
cp .env.example .env   # then edit it: every variable is explained in the file
mkdir -p local-data && chmod a+rwx local-data
nerdctl compose up -d --build
```

- Same addresses as with Docker: <http://localhost:8080> (or `FRONTEND_PORT`).
- Update: `git pull && nerdctl compose up -d --build`. Logs:
  `nerdctl compose logs -f backend`. Stop: `nerdctl compose stop`.
- If the backend starts before Postgres is ready, it exits and its restart
  policy starts it again a few seconds later.
- `setup.sh` and the start-up updater (`docker-compose.autoupdate.yml`)
  talk to Docker, so with nerdctl fill in `.env` by hand and update with
  the command above.

### Kubernetes (Helm)

A Helm chart is in `deploy/helm/opentb`. It runs the same three services
as Docker, with your `.env`: the web app is published on `FRONTEND_PORT`,
and the API stays inside the cluster, reached through the web app's nginx.
From the repository's folder:

```bash
cp .env.example .env    # then edit it
helm upgrade --install opentb deploy/helm/opentb -n opentb --create-namespace --set-file env=.env
```

The backend is ready about 40 s after the first start
(`kubectl -n opentb get pods -w`). OpenTB is then at
`http://<node address>:<FRONTEND_PORT>`: k3s, Docker Desktop and cloud
clusters publish it there (Service of type LoadBalancer). Port 30080 of
every node works too, also on clusters without a load balancer.

- **Update** after `git pull` or a change to `.env`: run the same command
  again. A changed `.env` restarts only the backend; the database reads
  `POSTGRES_*` only when it first creates its data.
- **Newer images:** `kubectl -n opentb rollout restart deployment/opentb-backend deployment/opentb-frontend`.
- **Without `.env`:** leave out `--set-file env=.env`. It runs with the
  defaults (ports 8080 / 3000, no info.stb keys).
- **One setting** without editing `.env`: `--set extraEnv.LOG_LEVEL=debug`.
  Every option is explained in `deploy/helm/opentb/values.yaml`.
- **Ports:** plain numbers in `.env` (`FRONTEND_PORT=8080`). The
  `127.0.0.1:1112` form of the server install is ignored here, and the
  default port is used.
- **Name and HTTPS** through the cluster's Ingress controller:
  `--set ingress.enabled=true --set ingress.host=opentb.example.com --set frontend.service.type=ClusterIP`
  (add `ingress.className` and `ingress.tls` as your cluster needs), and
  set `TRUSTED_PROXY_HOPS=2` in `.env`.
- **Your own build:** build the images under the same names where the
  cluster's container runtime sees them, and add
  `--set backend.pullPolicy=IfNotPresent --set frontend.pullPolicy=IfNotPresent`.
  On k3s, build straight into its containerd:

  ```bash
  sudo nerdctl --address /run/k3s/containerd/containerd.sock --namespace k8s.io build -t ghcr.io/beciu/opentb-backend:latest ./backend
  sudo nerdctl --address /run/k3s/containerd/containerd.sock --namespace k8s.io build -t ghcr.io/beciu/opentb-frontend:latest ./frontend
  ```

- Keep the backend at **one replica** (the chart does): it holds the
  info.stb throttle and other state in memory, and its `local-data` volume
  can be mounted by one pod at a time.
- **Data:** the database and `local-data` live on two volumes.
  `helm uninstall opentb -n opentb` keeps both, and installing again
  uses them. `kubectl delete namespace opentb` deletes everything, data
  included.
- **Check the chart without a cluster:**
  `helm lint deploy/helm/opentb --set-file env=.env`.

## Publishing the AC reports weekly

The backend writes one CSV per finished week (Monday–Sunday, Bucharest
time) of the AC reports made on this server:
`local-data/exports/ac-reports/2026-W41.csv` with
`id_raport,data_raport,vehicul,stare` (in Romanian, `stare` is `defect` or
`funcțional`; `id_raport` is a random id that only tells reports apart).
No names, no person fingerprints. A week's file is written once and never changed; later
reports only go into later weeks.
Heating reports go the same way into `local-data/exports/heating-reports/`.

Alongside it, a workbook of the whole STB fleet that week,
`local-data/exports/fleet/2026-W41.xlsx`, in Romanian (sheets Vehicule,
Modele, Rapoarte AC, Despre) plus `2026-W41.csv` (the Vehicule sheet, for
databases):
one row per vehicle with the fleet list (tramvaie.csv), model batches
(the Yutong trolleybuses 5601–5622 one by one), which models have AC, what
info.stb and mo-bi showed that week (lines, plate, passenger counts) and
the week's AC reports and verdict. Live sightings come from OpenTB's fleet
register, which notes every vehicle the APIs show.

To push them to a GitHub repository (one you can push to, cloned on the
server):

```bash
scripts/publish-ac-reports.sh /path/to/data-checkout     # files go in ac-reports/, heating-reports/, fleet/ and parc/
# every Monday at 01:00 (crontab -e):
0 1 * * 1  /path/to/OpenTB/scripts/publish-ac-reports.sh /path/to/data-checkout
```

Weeks already in the repository are skipped, so published weeks are never
overwritten.

## Configuration

All knobs live in `.env`. The most commonly tuned variables:

| Variable | Default | Notes |
| --- | --- | --- |
| `FRONTEND_PORT` | `8080` | Host port the PWA is published on (Docker and Kubernetes). |
| `BACKEND_PORT` | `3000` | Port the API listens on: on the host's 127.0.0.1 only with Docker, inside the cluster with Kubernetes. Riders reach it through the frontend. |
| `POSTGRES_PASSWORD` | `change-me` | Set this to a strong value before exposing the stack. |
| `GTFS_REFRESH_CRON` | `0 3 * * *` | Cron expression for the GTFS feed refresh (uses `TZ`). |
| `CORS_ORIGIN` | `*` | Restrict to a specific origin in production. |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Per-IP rate-limit window. |
| `RATE_LIMIT_MAX` | `1800` | Requests per window per IP. |
| `INFO_STB_WORKERS` | `3` | Concurrent in-flight calls to info.stb. |
| `ALERTS_POLLER_ENABLED` | `true` | Background notifications mirror. |
| `POLYLINE_SWEEP_ENABLED` | `true` | Nightly sweep refreshing polylines, stops, and the `is_deviated` flag (opened lines refresh on their own). |
| `POLYLINE_SWEEP_CRON` | `30 3 * * *` | When the nightly sweep runs (Bucharest time). |
| `INFO_STB_POLYLINE_STALE_AFTER_MS` | `1800000` | On-demand polyline refresh threshold (used by `/shape`). |
| `INFO_STB_STOPS_STALE_AFTER_MS` | `1800000` | On-demand stops refresh threshold (used by `/routes/{id}/stops`). |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error`. |

The full set, with explanations, is documented in `.env.example`. Backend-
and frontend-only variables for running each service standalone live in
`backend/.env.example` and `frontend/.env.example`.

## Development

```bash
# Backend (with TS hot-reload)
cd backend
cp .env.example .env
npm install
npm run dev          # listens on :3000

# Frontend (with Vite HMR)
cd frontend
cp .env.example .env # set VITE_API_PROXY_TARGET=http://localhost:3000
npm install
npm run dev          # listens on :5173, proxies /api to :3000
```

The frontend dev server speaks plain HTTP and won't register the service
worker (PWA features only kick in on the production build).

### Checks

Run these before you push. CI (`.github/workflows/checks.yml`) runs the
first two lines on every push to main and on every pull request.

```bash
cd backend  && npm run typecheck && npm run lint && npm test
cd frontend && npm run build && npm run lint && npm test
cd frontend && npm run test:e2e   # browser tests, see below
```

`npm run lint` is [oxlint](https://oxc.rs/docs/guide/usage/linter.html) and
`npm test` is [vitest](https://vitest.dev/); unit tests sit next to the
code as `*.test.ts`. `npm run test:e2e` runs the
[Playwright](https://playwright.dev/) tests in `frontend/e2e/` on a phone,
a desktop and Firefox, and saves a screenshot of each screen to
`frontend/e2e/screenshots/`. Install the browsers once with
`npx playwright install chromium firefox`. The tests start the Vite dev
server themselves. Without a backend, live data fails with "HTTP 502", so
the tests that need data fake the API.

## Independent project / Proiect independent

OpenTB is an **independent project**. It is not an official STB application and
is not affiliated with STB. Some of the vehicle pictograms used in the app are
graphic elements created by STB and taken from STB, one of them repainted; the
others were drawn for OpenTB. Which is which is listed in
[`frontend/public/vehicles/SOURCES.md`](frontend/public/vehicles/SOURCES.md).
The live-data API does not belong to STB: it
is developed and run by TPBI (Asociația de Dezvoltare Intercomunitară Zona
Metropolitană București, office@tpbi.ro) through `maps.mo-bi.ro`, and questions
about its use should go to TPBI.

This follows the written reply from STB (Departamentul Marketing, Serviciul
Comunicare), reg. no. 14310 of 26 May 2026, which asked that the origin of the
pictograms be stated clearly and that the app be identified plainly as an
independent project so nobody mistakes it for the official STB app.

> **Română.** OpenTB este un proiect independent. Nu este o aplicație oficială
> STB și nu este afiliat cu STB. O parte dintre pictogramele vehiculelor din
> aplicație sunt elemente grafice realizate de STB și au fost preluate de la
> STB, una dintre ele recolorată; celelalte au fost desenate pentru OpenTB
> (lista completă: `frontend/public/vehicles/SOURCES.md`). API-ul cu date în
> timp real nu aparține STB, fiind dezvoltat și administrat de TPBI (Asociația
> de Dezvoltare Intercomunitară Zona Metropolitană București, office@tpbi.ro),
> prin intermediul platformei `maps.mo-bi.ro`. Pentru aspecte privind utilizarea
> acestuia, eventuale limitări sau condiții de utilizare, adresați-vă direct
> TPBI. Conform răspunsului scris al STB nr. 14310 din 26 mai 2026.

## Contributors

- **[LogicalKarma](https://github.com/t6fb3m59)** — wrote the May 2026
  foundation of OpenTB (backend, data pipeline, arrivals).
- **Beciu** — the September 2026 onward work: map, arrivals, tickets
  guide, notifications, AC reports and their sharing between servers.
- **Claude** (Anthropic's AI assistant, via Claude Code) — co-wrote the
  September 2026 onward work with Beciu; credited as co-author on those
  commits.

## Credits

OpenTB stands on the shoulders of several public-good projects and
data sources. Specifically:

- **[NexTB][nextb] by [rocristoi][rocristoi]** — the original concept,
  the data integration patterns, and the per-tram model lookup table
  (now `data/tramvaie.csv`). OpenTB is a separate re-implementation that
  inherited the project's starting point with attribution.
- **[STB][stb] (Societatea de Transport București)** — operates the
  network and publishes the real-time vehicle and service-alerts feeds
  at `info.stb.ro`.
- **[TPBI][tpbi] (Transport Public București-Ilfov)** — publishes the
  daily-updated GTFS dataset at `gtfs.tpbi.ro`.
- **[mo-bi.ro][mobi]** — exposes the public real-time passenger-count
  feed consumed by both NexTB and OpenTB.
- **[Asociația Metrou Ușor][metrouusor]** — the community forum at
  `forum.metrouusor.com` whose ["Lista tramvaie STB"][lista] thread is
  the source of `tramvaie.csv`. Principal curator: forum user *V2A*,
  with edits from many regulars.
- **[OpenStreetMap][osm] contributors** — under the [Open Database
  License][odbl]. Tiles served from the OSM standard tile server.
- **[metrouusor.com][metrouusor]** — the wider portal documenting
  Bucharest's transit network, referenced for vehicle classifications.
- **[Open-Meteo][openmeteo]** — the hourly Bucharest forecast in the
  weather strip on the map, under [CC BY 4.0][ccby]. Fetched by the
  backend (`/api/v1/weather`), never by the browser.
- **[Material Symbols][symbols] by Google** — the ticket icon marking ticket
  offices and machines on the map (`confirmation_number`), under the Apache
  License 2.0.

[stb]: https://stbsa.ro
[tpbi]: https://tpbi.ro
[mobi]: https://mo-bi.ro
[metrouusor]: https://metrouusor.com
[lista]: https://forum.metrouusor.com/ViewTopic?topicId=5344
[osm]: https://www.openstreetmap.org
[symbols]: https://fonts.google.com/icons
[openmeteo]: https://open-meteo.com
[ccby]: https://creativecommons.org/licenses/by/4.0/
[odbl]: https://www.openstreetmap.org/copyright

## License

OpenTB is licensed under the **GNU Affero General Public License v3.0**, the
same license as the upstream [NexTB][nextb] project. See [`LICENSE`](LICENSE)
for the full text.

In short: you may use, modify and redistribute this software, but if you run
a modified version as a network-accessible service, you must make the source
of your modifications available to the users of that service. This is what
"Affero" means.

The mapping data displayed in the app is © OpenStreetMap contributors,
ODbL. Weather forecasts are by Open-Meteo, CC BY 4.0. The transit data (vehicles, stops, schedules, alerts) is the property
of STB, TPBI and the upstream operators — OpenTB only proxies it.
