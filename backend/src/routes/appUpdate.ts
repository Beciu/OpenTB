// The Android app's updates, from this server rather than GitHub (the
// repository is private, so GitHub hides its releases from the app). The
// owner drops the release's APKs into local-data/app/ ("OpenTB-<version>-
// <abi>.apk", as android/build.sh names them); the app asks for the newest
// one for its processor type, downloads it with a progress bar (resuming
// after a dropped connection, Range) and checks it against the SHA-256 given
// here. Android itself refuses an APK not signed with the app's key.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { config } from '../config.js';

export const appUpdateRouter = new Hono();

const DIR = () => path.join(config.localDataDir, 'app');
const NAME = /^OpenTB-(\d+\.\d+\.\d+)-(arm64-v8a|armeabi-v7a|x86_64)(?:-test)?\.apk$/;

type Apk = { version: string; abi: string; file: string; size: number; mtimeMs: number };

const newer = (a: string, b: string) => {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i];
  return false;
};

// The newest APK for each processor type.
async function newest(): Promise<Map<string, Apk>> {
  const out = new Map<string, Apk>();
  const names = await fs.promises.readdir(DIR()).catch(() => [] as string[]);
  for (const name of names) {
    const m = NAME.exec(name);
    if (!m) continue;
    const st = await fs.promises.stat(path.join(DIR(), name)).catch(() => null);
    if (!st?.isFile()) continue;
    const have = out.get(m[2]);
    if (!have || newer(m[1], have.version)) out.set(m[2], { version: m[1], abi: m[2], file: name, size: st.size, mtimeMs: st.mtimeMs });
  }
  return out;
}

// Hashing 95 MB takes a moment: once per file (until it changes).
const hashes = new Map<string, Promise<string>>();
function sha256(apk: Apk): Promise<string> {
  const key = `${apk.file}:${apk.size}:${apk.mtimeMs}`;
  let h = hashes.get(key);
  if (!h) {
    h = new Promise<string>((resolve, reject) => {
      const hash = crypto.createHash('sha256');
      fs.createReadStream(path.join(DIR(), apk.file))
        .on('data', (d) => hash.update(d))
        .on('error', reject)
        .on('end', () => resolve(hash.digest('hex')));
    });
    h.catch(() => hashes.delete(key));
    hashes.set(key, h);
  }
  return h;
}

appUpdateRouter.get('/app/latest', async (c) => {
  const apks = [...(await newest()).values()];
  if (!apks.length) return c.json({ error: 'NO_APK' }, 404);
  const version = apks.reduce((v, a) => (newer(a.version, v) ? a.version : v), apks[0].version);
  const list = await Promise.all(apks.map(async (a) => ({
    abi: a.abi, version: a.version, size: a.size, sha256: await sha256(a), url: `/api/v1/app/apk/${a.abi}`,
  })));
  c.header('Cache-Control', 'no-cache');
  return c.json({ version, apks: list });
});

appUpdateRouter.get('/app/apk/:abi', async (c) => {
  const apk = (await newest()).get(c.req.param('abi'));
  if (!apk) return c.json({ error: 'NOT_FOUND' }, 404);
  // "bytes=<from>-": the rest of a download that broke off.
  const from = Number(/^bytes=(\d+)-$/.exec(c.req.header('range') ?? '')?.[1] ?? 0);
  if (from >= apk.size) return c.body(null, 416, { 'Content-Range': `bytes */${apk.size}` });
  const body = Readable.toWeb(fs.createReadStream(path.join(DIR(), apk.file), { start: from })) as ReadableStream;
  return c.body(body, from ? 206 : 200, {
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Length': String(apk.size - from),
    ...(from ? { 'Content-Range': `bytes ${from}-${apk.size - 1}/${apk.size}` } : {}),
    'Content-Disposition': `attachment; filename="${apk.file}"`,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
    'X-OpenTB-Apk-Version': apk.version,
  });
});

// The server's identity, for the Android app: it keeps the public key it
// first saw (see android ServerPrefs.verify) and, before it hands a page its
// settings, admin key and device id, asks the server to sign a fresh random
// nonce. A different machine at the same home address (another network's
// 192.168.x.y) can't sign, so the app never loads it. The private key lives
// in local-data; losing it means the apps refuse this server until their
// addresses are saved again.
const IDENTITY_KEY_FILE = 'server-identity-key.pem';
let identity: Promise<{ priv: crypto.KeyObject; pub: string }> | null = null;
// One load for every caller (two first requests must not both make a key).
const serverIdentity = () => (identity ??= loadIdentity().catch((err) => { identity = null; throw err; }));
async function loadIdentity() {
  const file = path.join(config.localDataDir, IDENTITY_KEY_FILE);
  let priv: crypto.KeyObject;
  try {
    priv = crypto.createPrivateKey(await fs.promises.readFile(file, 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;  // a broken key file is not replaced silently
    priv = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
    await fs.promises.mkdir(config.localDataDir, { recursive: true });
    await fs.promises.writeFile(file, priv.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  }
  const pub = crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' }).toString('base64');
  return { priv, pub };
}

// GET /api/v1/server/identity?nonce=<32..128 hex>: { key, sig }. `key` is the
// SPKI public key, `sig` an ECDSA P-256 / SHA-256 signature (DER) of
// "opentb-server-identity:" + nonce, both base64.
appUpdateRouter.get('/server/identity', async (c) => {
  const nonce = c.req.query('nonce') ?? '';
  if (!/^[0-9a-f]{32,128}$/.test(nonce)) return c.json({ error: 'BAD_NONCE' }, 400);
  const id = await serverIdentity();
  const sig = crypto.sign('sha256', Buffer.from(`opentb-server-identity:${nonce}`), id.priv).toString('base64');
  c.header('Cache-Control', 'no-store');
  return c.json({ key: id.pub, sig });
});
