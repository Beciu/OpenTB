// Who may use this server (services/access).
// Anyone:
//   GET    /access                       this device: ok, invite (needs one) or rename (with the admin's message)
//   POST   /access/redeem                {code, name}: a user invite lets this device in, under that name
// Admins:
//   GET    /admin/access                 open invites, access keys, rename requests
//   POST   /admin/access/invites         a new user invite: its code, shown only now
//   DELETE /admin/access/invites/:id     cancels one
//   POST   /admin/access/keys            {label}: a key for a program (the LED board); shown only now
//   DELETE /admin/access/keys/:id        revokes one
//   POST   /admin/devices/:id/rename     {message}: ask a device for a new name; it is blocked until then
//   DELETE /admin/devices/:id/rename     takes the request back

import { Hono, type Context, type MiddlewareHandler } from 'hono';
import {
  KEY_HEADER, accessOf, cancelRename, grantDevice, cancelUserInvite, cleanKeyLabel, cleanRenameMessage, listAccess,
  makeAccessKey, makeUserInvite, redeemUserInvite, renameRequest, requestRename, revokeAccessKey,
} from '../services/access.js';
import { DEVICE_HEADER, cleanDeviceId, cleanDeviceName, deviceName, nameDevice } from '../services/devices.js';
import { adminAudit, callerOf, missed, tooManyMisses, unclaimed } from '../services/admins.js';
import { config } from '../config.js';
import { chargeNaming } from './devices.js';

export const accessRouter = new Hono();

/** Whether new devices need an invite: once someone runs the server, unless INVITE_ONLY=off. */
export const inviteOnly = (): boolean => config.inviteOnly && !unclaimed();

/** This call's access: its device (canonical id), admin session and key. */
export function callAccess(c: Context) {
  const device = cleanDeviceId(c.req.header(DEVICE_HEADER));
  const admin = callerOf(c);
  const access = accessOf({ device, admin: !!admin, key: c.req.header(KEY_HEADER) ?? c.req.query('key') ?? null });
  return { device, admin, access };
}

// Open to all: signing in (admins), asking about and using an invite, the
// server's identity and status, the Android app's own update check,
// notification inbox and server probe, and the weekly exports (the data
// repo copies them).
const ACCESS_OPEN = /^\/api\/v1\/(access(\/.*)?|admin\/me|admins\/.*|server\/identity|_status|app\/(latest|apk\/.*)|push\/inbox|ac-reports\/sharing|exports(\/.*)?)$/;

/**
 * The gate in front of /api (index.ts): once the server has an owner, a
 * new device needs a user invite, a program an access key, and a device
 * asked for a new name gets nothing until it gives one.
 */
export const accessGate: MiddlewareHandler = async (c, next) => {
  if (c.req.method === 'OPTIONS' || ACCESS_OPEN.test(c.req.path)) return next();
  const { device, admin, access } = callAccess(c);
  // Devices that come while nobody runs the server (or with INVITE_ONLY=off)
  // are let in for good, so claiming it, or turning invites on, locks
  // nobody out: the named ones only (every phone names itself first), so a
  // script making up ids can't fill access.json. An admin's device stays
  // let in after signing out.
  if (device && admin) grantDevice(device, 'admin', admin.person.name);
  else if (device && !inviteOnly() && deviceName(device)) grantDevice(device, 'existing');
  if (access === 'rename') {
    // Only the new name gets through, and the admin pages (to take it back).
    if (c.req.path === '/api/v1/devices' || (admin && c.req.path.startsWith('/api/v1/admin/'))) return next();
    return c.json({ error: 'RENAME_REQUIRED' }, 403);
  }
  // Naming is checked in routes/devices (a handover may let a device in).
  if (access === 'invite' && inviteOnly() && c.req.path !== '/api/v1/devices') {
    return c.json({ error: 'INVITE_REQUIRED' }, 403);
  }
  return next();
};

// This file's admin pages check for an admin themselves, whatever order
// the routers are mounted in.
const adminOnly: MiddlewareHandler = async (c, next) => (callerOf(c) ? next() : c.json({ error: 'ADMIN_ONLY' }, 403));
accessRouter.use('/admin/access', adminOnly);
accessRouter.use('/admin/access/*', adminOnly);
accessRouter.use('/admin/devices/:id/rename', adminOnly);

accessRouter.get('/access', (c) => {
  const { device, access } = callAccess(c);
  const r = device ? renameRequest(device) : null;
  return c.json({
    access: inviteOnly() || access === 'rename' ? access : 'ok',
    invite_only: inviteOnly(),
    ...(r ? { message: r.message, by: r.by } : {}),
  });
});

accessRouter.post('/access/redeem', async (c) => {
  if (tooManyMisses(c)) return c.json({ error: 'TOO_MANY_TRIES' }, 429);
  const device = cleanDeviceId(c.req.header(DEVICE_HEADER));
  if (!device) return c.json({ error: 'DEVICE_REQUIRED' }, 400);
  const b = (await c.req.json().catch(() => null)) as { code?: unknown; name?: unknown } | null;
  const name = cleanDeviceName(b?.name);
  if (!name) return c.json({ error: 'NAME_REQUIRED' }, 400);
  if (typeof b?.code !== 'string' || !redeemUserInvite(b.code, device)) {
    missed(c);
    return c.json({ error: 'CODE_INVALID' }, 400);
  }
  if (chargeNaming(c, device, name)) nameDevice(device, name);
  adminAudit('user invite used', null, device, name);
  return c.json({ ok: true, name });
});

/* ---- Admins ---- */

const by = (c: Context) => callerOf(c)?.person ?? null;

accessRouter.get('/admin/access', (c) => {
  const a = listAccess();
  return c.json({ ...a, renames: a.renames.map((r) => ({ ...r, name: deviceName(r.device) })) });
});

accessRouter.post('/admin/access/invites', (c) => {
  const p = by(c)!;
  const r = makeUserInvite(p.name);
  adminAudit('user invite made', p, null);
  return c.json(r, 201);
});

accessRouter.delete('/admin/access/invites/:id', (c) => {
  if (!cancelUserInvite(c.req.param('id'))) return c.json({ error: 'NOT_FOUND' }, 404);
  adminAudit('user invite cancelled', by(c), null);
  return c.body(null, 204);
});

accessRouter.post('/admin/access/keys', async (c) => {
  const b = (await c.req.json().catch(() => null)) as { label?: unknown } | null;
  const label = cleanKeyLabel(b?.label);
  if (!label) return c.json({ error: 'LABEL_REQUIRED' }, 400);
  const p = by(c)!;
  const r = makeAccessKey(p.name, label);
  adminAudit('access key made', p, null, label);
  return c.json({ ...r, header: KEY_HEADER }, 201);
});

accessRouter.delete('/admin/access/keys/:id', (c) => {
  if (!revokeAccessKey(c.req.param('id'))) return c.json({ error: 'NOT_FOUND' }, 404);
  adminAudit('access key revoked', by(c), null);
  return c.body(null, 204);
});

accessRouter.post('/admin/devices/:id/rename', async (c) => {
  const id = cleanDeviceId(c.req.param('id'));
  if (!id) return c.json({ error: 'DEVICE_REQUIRED' }, 400);
  const b = (await c.req.json().catch(() => null)) as { message?: unknown } | null;
  const message = cleanRenameMessage(b?.message);
  if (!message) return c.json({ error: 'MESSAGE_REQUIRED' }, 400);
  const p = by(c)!;
  requestRename(p.name, id, message, deviceName(id));
  adminAudit('rename asked', p, id, deviceName(id));
  return c.body(null, 204);
});

accessRouter.delete('/admin/devices/:id/rename', (c) => {
  const id = cleanDeviceId(c.req.param('id'));
  if (!id || !cancelRename(id)) return c.json({ error: 'NOT_FOUND' }, 404);
  adminAudit('rename request taken back', by(c), id, deviceName(id));
  return c.body(null, 204);
});
