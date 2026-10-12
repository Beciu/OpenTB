// Admin devices: the server owner's own phone (or phones), which see the
// owner's pages in Settings (the info.stb throttle log, the bug reports
// and feedback riders sent). A device has admin privileges when
//   - its device id (services/devices) is listed in
//     local-data/admin-devices.txt (one id per line, # for notes), and
//   - it calls from the server's own network: a private address, or the
//     address PUBLIC_HOST points at (at home, the router hands a call to
//     the server's internet address back inside, from that address).
// Other devices on the home network use the server as anyone else does.
//
// The first admin can claim the place by name: with ADMIN_CLAIM_NAME set
// (say "Beciu S24 Ultra") and no admin listed yet, the first device on
// the server's own network to give that name is written to the file.
// From then on the name grants nothing; the file decides.

import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import type { Context } from 'hono';
import { config } from '../config.js';
import { log } from '../log.js';
import { clientKey } from '../middleware/rateLimit.js';
import { DEVICE_HEADER, cleanDeviceId } from './devices.js';

const FILE = 'admin-devices.txt';
const admins = new Set<string>();
let file = '';

export async function initAdmins(): Promise<void> {
  file = path.join(config.localDataDir, FILE);
  try {
    const text = fs.existsSync(file) ? await fs.promises.readFile(file, 'utf8') : '';
    for (const l of text.split('\n')) {
      const id = cleanDeviceId(l.replace(/#.*/, '').trim());
      if (id) admins.add(id);
    }
    log.info('admin devices', { count: admins.size, claimable: admins.size === 0 && !!config.adminClaimName });
  } catch (err) {
    log.warn('admin devices file unreadable', { file, err: String(err) });
  }
}

// A private, loopback or link-local address.
export function isPrivateAddress(ip: string | null): boolean {
  if (!ip) return false;
  const a = ip.toLowerCase().replace(/^::ffff:/, '');
  if (/^(127|10)\.\d+\.\d+\.\d+$/.test(a) || /^192\.168\.\d+\.\d+$/.test(a) || /^169\.254\.\d+\.\d+$/.test(a)) return true;
  const m = /^172\.(\d+)\.\d+\.\d+$/.exec(a);
  if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  return a === '::1' || /^f[cd][0-9a-f]{2}:/.test(a) || /^fe80:/.test(a);
}

// The addresses PUBLIC_HOST points at, looked up every 10 minutes.
let publicAddrs: { at: number; addrs: Set<string> } = { at: 0, addrs: new Set() };
async function serverPublicAddresses(): Promise<Set<string>> {
  if (!config.publicHost) return publicAddrs.addrs;
  if (Date.now() - publicAddrs.at > 600_000) {
    publicAddrs.at = Date.now();
    try {
      const found = await dns.promises.lookup(config.publicHost, { all: true });
      publicAddrs.addrs = new Set(found.map((f) => f.address));
    } catch (err) {
      log.warn('PUBLIC_HOST lookup failed', { host: config.publicHost, err: String(err) });
    }
  }
  return publicAddrs.addrs;
}

/** The call comes from the server's own network. */
export async function fromOwnNetwork(c: Context): Promise<boolean> {
  const ip = clientKey(c);
  if (isPrivateAddress(ip)) return true;
  return !!ip && (await serverPublicAddresses()).has(ip.replace(/^::ffff:/, ''));
}

/** The calling device has admin privileges (listed, and on the server's own network). */
export async function isAdmin(c: Context): Promise<boolean> {
  const id = cleanDeviceId(c.req.header(DEVICE_HEADER));
  return !!id && admins.has(id) && (await fromOwnNetwork(c));
}

async function addAdmin(id: string, note: string): Promise<void> {
  admins.add(id);
  try {
    await fs.promises.mkdir(config.localDataDir, { recursive: true });
    await fs.promises.appendFile(file, `# ${note}, ${new Date().toISOString()}\n${id}\n`);
  } catch (err) {
    log.warn('admin device not saved (admin until restart)', { err: String(err) });
  }
}

/** An admin device handed its id over (services/devices aliasDevice): the new id is admin too. */
export async function inheritAdmin(c: Context, oldId: string, newId: string): Promise<void> {
  if (!admins.has(oldId) || admins.has(newId) || !(await fromOwnNetwork(c))) return;
  await addAdmin(newId, `handed over from ${oldId}`);
  log.info('admin device id handed over');
}

/** A device named itself: the first admin may claim the place by name. */
export async function maybeClaimAdmin(c: Context, id: string, name: string): Promise<void> {
  const want = config.adminClaimName;
  if (!want || admins.size > 0 || name.toLowerCase() !== want.toLowerCase()) return;
  if (!(await fromOwnNetwork(c))) return;
  await addAdmin(id, `${name}, claimed`);
  log.info('admin device claimed', { name });
}
