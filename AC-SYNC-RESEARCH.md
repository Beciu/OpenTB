# AC report sync between OpenTB servers: research and decisions

*Last updated: 2026-10-04*

## Goal

People who report a vehicle's AC as working or broken on one OpenTB server should help people on every other OpenTB server, without one central server or database that everything depends on. Each OpenTB Docker install keeps its own database, and the servers exchange reports. The servers are not fully peer-to-peer: servers talk to each other, while phones only ever talk to their own server.

## How Piped does it (the reference)

Piped (an alternative YouTube front-end) links its instances through **Matrix**:

- Each Piped instance keeps **its own database**. Matrix is only a shared room where instances post small updates for each other: video info (views, title, length), channel info, and requests to fetch videos that are blocked in some countries.
- Each instance has a **bot account** on a Matrix homeserver. Piped recommends Conduit. The bot reads the room through the normal `/sync` API, filtered to its `video.piped.*` event types.
- **Trust is a fixed allow-list**: `authorized-users.json` on GitHub, with 13 accounts. Events from anyone else are ignored. Events from listed accounts are accepted without checking their content.
- Joining is manual. You need a public, listed instance, and you ask the maintainer for an account.

**What to take from it:** "own DB + shared room + allow-list" works.

**Its weaknesses:**
- One room and one approval list make it partly centralised.
- There is no check on what trusted servers send.
- The project itself is struggling because YouTube blocks it (about 15 public instances left in 2026), so it's a model to learn from, not something to depend on.

## Things that apply to every option

| Topic | What it means for OpenTB |
|---|---|
| **Fake reports** | This is the real problem, more than syncing. Once reports are shared, one spammer affects every server. Each server must rate-limit its own users, count one vote per person, and be able to stop trusting another server. |
| **Data model** | "Latest report wins" breaks across servers: clocks differ and verdicts keep flipping. Reports must be stored individually, and the verdict must be a majority vote. **Done** (see the bottom of this document). |
| **Conflicts** | Reports are only ever added, never edited, and order doesn't matter. Every server ends up with the same pile of reports, so syncing has no conflicts. This is the easiest kind of data to sync without a central server. |
| **Privacy** | Only share the vehicle number, working or broken, the time, the report ID and the sending server's ID. Never IPs, device IDs or anything about the reporter. Synced data is hard to delete, so send as little as possible. |
| **Reachability** | For HTTP and Matrix, each server must be reachable from the internet with a **domain name and HTTPS**. For home hosting, that means a domain (DuckDNS is free), router port forwarding and a reverse proxy such as Caddy. Docker can't do this for the operator. |
| **Volume** | Phones send reports to their own server over normal HTTP in every option. Between servers, batch updates (e.g. one message every ~10 s). Even 100,000 reports a day becomes a few messages a minute. The real popularity limit is the **info.stb API** (1 request at a time, refuses more), not the syncing. |
| **"Install" button** | A button in the app can't start Docker containers. The browser can't, and giving the backend control of Docker would hand an attacker the whole machine. Instead, the app shows the command, and the operator runs it once. |

## The options

### A. One central OpenTB server (today)

Everyone uses one server, run by Beciu.

- **Pros:**
  - simplest by far;
  - nothing to sync;
  - users just open a link;
  - easy to fix and update.
- **Cons:**
  - if that server or its owner disappears, the data goes with it;
  - one place to attack or block;
  - hosting costs land on one person.
- **Fit:** the right choice **now**. Most people will never host a server.

### B. Plain HTTP between OpenTB servers

Each backend exposes a signed feed such as `GET /federation/ac-reports?since=…` and asks the servers on its list for anything new every minute or so. A server that was offline asks for everything since it was last online.

- **Pros:**
  - least code;
  - no new containers;
  - easy to understand and debug;
  - uses the same report format as the other options.
- **Cons:**
  - every server must know every other server's address, and that list is edited by hand;
  - each server polls all the others, which gets messy past roughly 10 servers;
  - needs a domain and HTTPS;
  - signing, retries and blocking must be built ourselves.
- **Fit:** best for **a few known servers**, such as friends' servers.

### C. Matrix with our own homeserver (Tuwunel or Conduit)

Each OpenTB install gets a small homeserver container. The backend's bot account posts events of type `ro.opentb.ac.report` to one shared room, e.g. `#opentb-ac:domain`. The homeservers copy the messages to each other (that copying is called "federation"), and each backend reads the room and saves the reports in its own database. Use **normal room messages, not room state**: Matrix rooms get slow for new servers to join when there is a lot of state.

- **How setup works:** the backend creates its own bot account on its local homeserver with a secret token generated on first start. Open sign-up stays off. It then joins the room automatically, so the operator never needs Element. Encryption stays off, because the data is public and bots make encryption complicated.
- **Offline:** reports are always saved to Postgres first and marked "not sent yet", then sent. If the homeserver is down, they go out when it's back. A homeserver that comes back fetches what it missed from the others. The room survives as long as any homeserver in it survives.
- **Storage:** Tuwunel keeps its data in a database file inside a Docker volume. Every homeserver in the room keeps a full copy, and every OpenTB Postgres keeps the parsed reports.
- **Resources:** about 50–100 MB RAM, up to about 200 MB when busy, so a 256 MB container limit. Disk is tiny: about 1 KB per report, under 0.5 GB a year even at 1,000 reports a day. These are published Conduit figures; Tuwunel still needs measuring.
- **Pros:**
  - servers only need to know the room, not each other;
  - catch-up after downtime, signatures and server blocking (server ACLs, power levels) come built in;
  - you can watch the room in Element for debugging;
  - mature and well documented;
  - Tuwunel is actively maintained (1.9.3, Sep 2026).
- **Cons:**
  - one more container per server;
  - still needs a domain and HTTPS;
  - more moving parts than option B;
  - the room has an admin, which is a soft central point;
  - messages can't really be deleted once they've spread to other servers.
- **Fit:** best when **many servers that don't know each other** join.

### C2. Matrix through matrix.org instead of our own homeserver

- **Pros:** no extra container.
- **Cons:**
  - accounts need a captcha and an email, so they can't be created automatically;
  - matrix.org limits how many messages an account can send;
  - everything depends on matrix.org being up.
- **Fit:** testing only.

### D. Nostr

Each server has a keypair and publishes signed events to "relays", which only store and forward them. Kind `30078` is reserved for app data, and "addressable" events keep only the latest version per key.

- **Pros:**
  - lighter than Matrix, with no homeserver to run;
  - can use public relays;
  - every event is signed;
  - also "not quite P2P".
- **Cons:**
  - servers must use the same relays;
  - no guaranteed catch-up if a relay drops events;
  - fewer moderation tools;
  - a smaller ecosystem for non-social apps.
- **Fit:** a solid plan B if Matrix feels too heavy.

### E. True P2P (libp2p, Hyperswarm/Holepunch)

Servers find each other and connect directly, even behind home routers.

- **Pros:** **no domain, port forwarding or HTTPS needed**, which is the hardest step for people hosting at home.
- **Cons:**
  - still needs a few always-on "bootstrap" nodes, plus relays when a direct connection fails, and some home routers block direct connections;
  - harder to debug;
  - fewer tools;
  - moderation must be built ourselves.
- **Fit:** worth a prototype if most servers will run **at friends' homes**.

### F. Database replication (Postgres to Postgres)

- **Pros:** built into Postgres.
- **Cons:**
  - every server must trust every other completely;
  - fragile setup;
  - opens database ports to the internet.
- **Fit:** no.

### G. Blockchain

- **Cons:** slow, heavy and costly, and it solves nothing the options above don't.
- **Fit:** no.

### H. STB adds it to InfoTB (through ScapeLabs)

STB already knows which vehicles have AC, and controls the API limits and the app every citizen already has.

- **Pros:**
  - reaches everyone;
  - reports can be checked against real fleet data;
  - their maintenance teams could use "AC broken" reports;
  - no one needs to self-host.
- **Cons:** depends on STB's interest and timeline, and OpenTB loses control of the feature.
- **Fit:** the **highest-impact** path. Pitch it with a working demo and real numbers.
- **On scale:** a single STB server wouldn't need Matrix at all, since it has one database. Matrix only matters between independent servers. If STB and community servers both exist, batching keeps the traffic between them tiny however many users there are.

## Comparison

| Option | Setup effort for operators | Works at home without a domain | Many unknown servers | Built-in moderation | Code to write |
|---|---|---|---|---|---|
| A. Central server | none | n/a | n/a | n/a | none |
| B. Plain HTTP | domain + HTTPS | ✗ | ✗ | ✗ | small |
| C. Matrix (own homeserver) | domain + HTTPS + 1 container (automatic) | ✗ | ✓ | ✓ | medium |
| C2. Matrix (matrix.org) | manual account | ✓ | ✓ | ✓ | medium |
| D. Nostr | none (public relays) | ✓ | ✓ | partial | medium |
| E. True P2P | 1 container | ✓ | ✓ | ✗ | large |
| F. DB replication | hard | ✗ | ✗ | ✗ | small |
| H. STB integration | none | n/a | n/a | n/a | depends on STB |

## Recommended course

1. Keep **one OpenTB server** (A) for now. Simplicity is what gets people to use it.
2. **Contact STB through ScapeLabs** (H) with a demo and report statistics.
3. Make the data ready for syncing now (done), but build syncing only when it's actually needed, e.g. STB says no and other people want their own servers:
   - **plain HTTP** (B) for a few known servers;
   - **Matrix** (C) once many servers appear;
   - **P2P** (E) if most hosting turns out to be at home without domains.

   The report format stays the same, so switching later only changes how reports travel.

## What was implemented (2026-10-04)

**Reports are votes:**
- Every AC report is now stored separately in `ac_report_events`.
- A vehicle's AC verdict is a time-weighted majority of the last **14 days**, worked out in `backend/src/services/acVotes.ts`:
  - a report's weight halves every **3 days**;
  - broken counts as +, working as −;
  - a total under **0.25** either way means no verdict, so the model spec shows again (a single report fades out after about 6 days);
  - verdicts are recomputed after each report and every hour.
- **One vote per person per vehicle:** a salted hash of the reporter's IP that never leaves the server. **At most 30 reports per person per hour**, after which the API returns `429 TOO_MANY_REPORTS`.
- The result is written to `ac_reports`, so the arrivals path is still one lookup and `GET /api/v1/ac-reports` is unchanged.
- **Ready for syncing:** each report has a unique `id` and an `origin`, the server's own `server_id`, stored in the new `server_meta` table and created once by migration `0004_ac_report_events`. Old reports were carried over as events.

**Sharing status and the info box:**
- `GET /api/v1/ac-reports/sharing` returns whether sharing is on, the server's public key, the relays in use and the servers counted (see below).
- **Info box on the AC tab** while sharing is off:
  - **Opened from the local network** (localhost, `*.local`, private IPs): it explains that sharing is off and shows the command `echo AC_SYNC=on >> .env && docker compose up -d` with a Copy button, plus a short note on what it does and what is shared.
  - **Opened from anywhere else:** it says to ask whoever runs the server to turn sharing on.
  - **Buttons:** "Remind me in 24 hours" and "Don't show again" (which asks for confirmation first). There's no close button.
  - **When the box isn't shown:** a small line says "Shared with other servers: yes/no". "No" is bright red, "yes" is green.
  - The box is translated into Romanian, and the AC page text now explains the voting.
- **Tested:**
  - voting, one-vote-per-person, ageing and the hourly limit were checked through the API;
  - the box was checked in headless Edge from localhost and from a non-local hostname, in English and Romanian.

**Vehicle number rules** (from `vehicles.csv` and `ranges.csv`; `lib/fleetRules.ts`, `GET /api/v1/ac-reports/vehicle/:fleet`):
- **Clean-up:** digits only, leading zeros dropped, at most 4 digits. Every known number fits:
  - trams: 5–4049;
  - trolleybuses: 5100–5622;
  - buses: 4100–7300;
  - regional STV buses: in the 8000s.
- **As you type,** the form shows what the number is ("✓ Bus 6438 · Otokar Kent 12m"), so typos are easy to spot.
- **Unknown numbers** only get a warning, because the data is incomplete (e.g. the STV regional buses). A live sample of 70 vehicles matched the data for 69; the miss was STV bus 8342.
- **Models listed without AC** (`modele.csv`, e.g. V3A-93 trams) can still be reported, since they may get AC later; reports win over the model data.

**Known limits:**
- The command in the box **doesn't do anything yet**: there is no `sync` profile in `docker-compose.yml`.
- ~~The per-person check uses the first `X-Forwarded-For` address, so a determined user can fake it.~~ Fixed 2026-10-09: the visitor's address is read from the end of the list, past the proxies OpenTB knows about (`TRUSTED_PROXY_HOPS`: 1 = OpenTB alone, 2 = behind another reverse proxy), so addresses the visitor writes in are ignored.

## Implemented: sharing over Nostr public relays (2026-10-08)

After testing every option against live public servers (see the P2P options report), sharing was built on **Nostr, using public relays only**.

- **Switch:** `AC_SYNC=on` in `.env`, then `docker compose up -d`. Off by default; when off, the server never contacts any relay.
- **Identity:** each server makes its own Nostr key once (kept in `server_meta`) and shows it at `GET /api/v1/ac-reports/sharing` and, on the local network, in the AC tab.
- **What is shared:** one signed, *replaceable* summary per server (kind 30078, `d = "opentb-ac"`) with the server's own vote per vehicle: score, number of people, newest report. Relays keep only the latest one per server, so nothing piles up. It carries a 30-day expiry, so servers that stop updating fade out. Raw reports never leave the server.
- **Size, guaranteed under 1 MB:** fleet numbers are 1–9999, so a summary has at most 9,999 entries. The worst case is about 360 KB, and that is checked at every start. A realistic summary (~2,500 vehicles) is about 73 KB. Every summary is measured before sending and, if it exceeds 1 MB or the smallest limit of the relays in use, the weakest votes are left out first.
- **Relays, ranked at every start and every 6 hours:** 11 well-known free relays are checked for their published rules (payment, login or restricted writing rule a relay out) and for a real round trip. The usable ones are ordered by reputation tier, then speed. The best 5 are used (`NOSTR_MAX_RELAYS`), and the list can be replaced with `NOSTR_RELAYS`.
- **Trust (open, no gatekeeper):** any OpenTB server's summary counts. Each is signature-checked, expiry-checked and strictly validated, then stored (`ac_remote_summaries`) and added to the vote, faded by its age like local reports. Since Nostr keys are free, safeguards keep faking expensive (`services/syncPolicy`):
  - a new server counts after 2 days of publishing;
  - a server's say on one vehicle is at most ±10 (ten fresh reports), times the **influence it earns by agreeing**: each server's votes are compared with this server's own riders where they have a clear verdict, otherwise with all other servers together (weighted by their influence). New servers start at 20%; agreeing raises it toward 100% (about 20 agreeing comparisons); mostly disagreeing drops it to 0, so a lying server stops counting. It's recalculated from the current summaries each time, with no history kept;
  - at most 100 other servers count, longest-running first;
  - `NOSTR_BLOCKED_KEYS` never count. `NOSTR_TRUSTED_KEYS` always count, from the start and uncapped; `NOSTR_TRUST=listed` limits counting to that list.
- **Relay outages:** if no relay in use takes the summary, the server re-ranks the relays at once (at most every 15 minutes while the outage lasts) instead of waiting for the 6-hourly check. The AC tab shows "on, reconnecting" rather than "off". Votes already received keep counting meanwhile.
- **Setup:** `./setup.sh` does the whole install in one command (manual steps stay in the README).
- **Weekly public export:** one CSV per finished ISO week of this server's reports (`local-data/exports/ac-reports/YYYY-Www.csv`, in Romanian: id_raport, data_raport, vehicul, stare), written once in exclusive mode and never changed. `scripts/publish-ac-reports.sh` pushes new weeks to a GitHub checkout and skips weeks already there. This is the permanent public archive; relays only ever hold the current summaries.
- **Names and counters (local only):** every device has a name ("Andrei's phone"), asked for when the app first opens, and a device id (random in a browser, derived from Android's id in the app); the server refuses a report without them (`NAME_REQUIRED`, `DEVICE_REQUIRED`), and caps each device at 2 reports about one vehicle and 20 in all per day. One device counts once per vehicle in the vote. Each report made on this server is also written, with that name, to `local-data/ac-reports-by-device.csv` (report id, time, vehicle, status, device), a file for the server's owner only. The database and the shared summaries carry no device information. The AC tab shows "Reports from <name>" and "All reports on this server".
- **Rhythm:** every 5 minutes the server publishes if its votes changed (and at least every 6 hours anyway), and reads trusted summaries.
- **Tested live:** two servers (one a throwaway test key) synced through the real relays. The summary reached 5/5 relays; the other server verified it and its verdicts changed accordingly. Trimming was checked with tiny budgets. Test data was removed from the relays and the database.

## Future plans

1. Talk to STB through ScapeLabs, with the demo and vote statistics.
2. ~~Choose the transport~~ Done: Nostr with public relays (see above). Optional later: an OpenTB-run relay as the primary.
3. Add an outbox: reports are saved first and sent later, so nothing is lost while a server or homeserver is offline.
4. Add a trusted-servers list (allow-list plus a block-list) and per-server weighting of incoming votes.
5. Check votes against STB fleet data if STB provides it.
6. Optionally, let the app keep a report on the phone and retry it when the server is unreachable.
7. ~~Harden the per-person identification against forged `X-Forwarded-For`.~~ Done (`TRUSTED_PROXY_HOPS`).

## Sources

- Piped: <https://github.com/TeamPiped/Piped>
- Piped federation: <https://github.com/TeamPiped/piped-federation>
- Piped backend (SyncRunner.java): <https://github.com/TeamPiped/Piped-Backend/blob/master/src/main/java/me/kavin/piped/utils/matrix/SyncRunner.java>
- Piped instances wiki: <https://github.com/TeamPiped/Piped/wiki/Instances/408b500c3e205e95a197d42b33345c1f207ba62b>
- Invidious vs Piped (2026): <https://dev.to/selfhostingsh/invidious-vs-piped-4ijn>
- Matrix Client-Server API: <https://spec.matrix.org/latest/client-server-api/>
- Faster remote room joins: <https://matrix.org/blog/2022/10/18/testing-faster-remote-room-joins/>
- Conduit: <https://matrixdocs.github.io/docs/servers/conduit>
- Tuwunel releases: <https://github.com/matrix-construct/tuwunel/releases>
- Nostr protocol: <https://nostr.how/en/the-protocol>
- Nostr relays explained: <https://nostr.co.uk/learn/nostr-relays-explained/>
