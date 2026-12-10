// Admin sign-in and the admin people (services/admins).
// Anyone:
//   GET    /admin/me                    signed in? as whom, fresh, is the server set up
//   POST   /admins/code                 {code, name?}: an invite or the setup code signs this device in
//   POST   /admins/passkey/options      a passkey sign-in starts (also: the fingerprint before a risky change)
//   POST   /admins/passkey              {ticket, response}: … and ends
//   POST   /admins/approve              this device asks an admin to sign it in: a number to show
//   POST   /admins/approve/poll         {id, secret}: answered yet? approved signs it in
//   POST   /admins/migrate              the old admin key (header X-OpenTB-Admin) swapped once for a session
//   POST   /admins/signout              ends this device's session
// Signed in (the /admin/* guard in routes/devices):
//   POST   /admin/passkey/options       a new passkey for yourself starts (fresh, or your first)
//   POST   /admin/passkey               {ticket, response}: … and is saved
//   DELETE /admin/passkeys/:id          (fresh) yours, or (owner) anyone's
//   GET    /admin/approvals             devices asking to be signed in
//   POST   /admin/approvals/:id         {number} (fresh): the number the device shows
//   DELETE /admin/approvals/:id         refuses one
//   GET    /admin/people                everyone, their passkeys and signed-in devices
//   POST   /admin/people                {name} (owner, fresh): a new admin, with an invite
//   POST   /admin/people/:id/invite     (owner, fresh): a new invite for them
//   DELETE /admin/people/:id            (owner, fresh)
//   DELETE /admin/sessions/:id          signs a device out: yours, or (owner, fresh) anyone's
//   GET    /admin/log                   the activity log, newest first
// Every call that changes something must come from OpenTB's own page (index.ts).

import { Hono, type Context } from 'hono';
import {
  type Caller, addPerson, adminLog, answerApproval, callerOf, cleanPersonName, denyApproval, findPerson,
  finishLogin, finishRegistration, isFreshCaller, listPeople, loginOptions, makeInvite, mayAddPasskey, missed,
  pendingApprovals, pollApproval, redeemCode, registrationOptions, removePasskey, removePerson, removeSession,
  requestApproval, servedName, signOut, swapLegacyKey, tooManyMisses, unclaimed,
} from '../services/admins.js';
import { notifyAdminsOfRequest } from '../services/pushNotify.js';

export const adminsRouter = new Hono();

const who = (p: { id: string; name: string; owner: boolean }) => ({ id: p.id, name: p.name, owner: p.owner });
const body = async <T,>(c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Partial<T>;

adminsRouter.get('/admin/me', (c) => {
  const me = callerOf(c);
  return c.json({
    admin: !!me,
    person: me ? who(me.person) : null,
    session: me ? { id: me.session.id, how: me.session.how, fresh: isFreshCaller(me), until: new Date(me.session.exp).toISOString() } : null,
    passkeys: me ? me.person.passkeys.length : 0,
    // A passkey works only at the name it was made for.
    passkeys_here: me ? me.person.passkeys.filter((k) => k.rp === servedName(c)).length : 0,
    unclaimed: unclaimed(),
  });
});

/* ---- Signing in ---- */

adminsRouter.post('/admins/code', async (c) => {
  if (tooManyMisses(c)) return c.json({ error: 'TOO_MANY_TRIES' }, 429);
  const b = await body<{ code: unknown; name: unknown }>(c);
  const r = typeof b.code === 'string' ? await redeemCode(c, b.code, b.name) : { ok: false as const, error: 'CODE_INVALID' as const };
  if (!r.ok) {
    if (r.error === 'CODE_INVALID') missed(c);
    return c.json({ error: r.error }, r.error === 'NAME_REQUIRED' ? 400 : 404);
  }
  return c.json({ person: who(r.person), what: r.what }, 201);
});

adminsRouter.post('/admins/passkey/options', async (c) => {
  const r = await loginOptions(c);
  return r ? c.json(r) : c.json({ error: 'PASSKEYS_UNAVAILABLE' }, 400);
});

adminsRouter.post('/admins/passkey', async (c) => {
  if (tooManyMisses(c)) return c.json({ error: 'TOO_MANY_TRIES' }, 429);
  const b = await body<{ ticket: unknown; response: unknown }>(c);
  const r = await finishLogin(c, b.ticket, b.response);
  if (!r) { missed(c); return c.json({ error: 'PASSKEY_REFUSED' }, 401); }
  return c.json({ person: who(r.person), renewed: r.renewed });
});

adminsRouter.post('/admins/approve', async (c) => {
  if (unclaimed()) return c.json({ error: 'NO_ADMINS' }, 409);
  if (callerOf(c)) return c.json({ error: 'ALREADY_SIGNED_IN' }, 409);
  const r = requestApproval(c);
  if (r === 'busy') return c.json({ error: 'TOO_MANY_REQUESTS' }, 429);
  void notifyAdminsOfRequest().catch(() => {});
  return c.json(r, 201);
});

adminsRouter.post('/admins/approve/poll', async (c) => {
  const b = await body<{ id: unknown; secret: unknown }>(c);
  const r = pollApproval(c, b.id, b.secret);
  return c.json({ state: r.state, ...(r.person ? { person: who(r.person) } : {}) });
});

adminsRouter.post('/admins/migrate', (c) => {
  const p = swapLegacyKey(c);
  return p ? c.json({ person: who(p) }) : c.json({ error: 'KEY_UNKNOWN' }, 404);
});

adminsRouter.post('/admins/signout', (c) => {
  signOut(c);
  return c.body(null, 204);
});

/* ---- Signed in ---- */

const NOT_SIGNED_IN = { error: 'NOT_SIGNED_IN' } as const;
const FRESH_REQUIRED = { error: 'FRESH_REQUIRED' } as const;
const OWNER_ONLY = { error: 'OWNER_ONLY' } as const;
// Admin routes need a session (the guard in routes/devices already said
// so); risky ones a fresh one.
const signedIn = (c: Context): Caller => callerOf(c);

adminsRouter.post('/admin/passkey/options', async (c) => {
  const me = signedIn(c);
  if (!me) return c.json(NOT_SIGNED_IN, 401);
  if (!mayAddPasskey(me)) return c.json(FRESH_REQUIRED, 403);
  const r = await registrationOptions(c, me);
  return r ? c.json(r) : c.json({ error: 'PASSKEYS_UNAVAILABLE' }, 400);
});

adminsRouter.post('/admin/passkey', async (c) => {
  const me = signedIn(c);
  if (!me) return c.json(NOT_SIGNED_IN, 401);
  const b = await body<{ ticket: unknown; response: unknown }>(c);
  const pk = await finishRegistration(me, b.ticket, b.response);
  return pk ? c.json({ id: pk.id }, 201) : c.json({ error: 'PASSKEY_REFUSED' }, 400);
});

adminsRouter.delete('/admin/passkeys/:id', (c) => {
  const me = signedIn(c);
  if (!me) return c.json(NOT_SIGNED_IN, 401);
  if (!isFreshCaller(me)) return c.json(FRESH_REQUIRED, 403);
  const r = removePasskey(me, c.req.param('id'));
  if (r === 'ok') return c.body(null, 204);
  if (r === 'not-found') return c.json({ error: 'NOT_FOUND' }, 404);
  return c.json(r === 'not-allowed' ? OWNER_ONLY : { error: 'LAST_OWNER_PASSKEY' }, 409);
});

adminsRouter.get('/admin/approvals', (c) => {
  if (!signedIn(c)) return c.json(NOT_SIGNED_IN, 401);
  return c.json({ requests: pendingApprovals() });
});

adminsRouter.post('/admin/approvals/:id', async (c) => {
  const me = signedIn(c);
  if (!me) return c.json(NOT_SIGNED_IN, 401);
  if (!isFreshCaller(me)) return c.json(FRESH_REQUIRED, 403);
  const b = await body<{ number: unknown }>(c);
  const r = answerApproval(me, c.req.param('id'), b.number);
  if (r === 'approved') return c.body(null, 204);
  return c.json({ error: r === 'wrong-number' ? 'WRONG_NUMBER' : 'NOT_FOUND' }, r === 'wrong-number' ? 409 : 404);
});

adminsRouter.delete('/admin/approvals/:id', (c) => {
  const me = signedIn(c);
  if (!me) return c.json(NOT_SIGNED_IN, 401);
  return denyApproval(me, c.req.param('id')) ? c.body(null, 204) : c.json({ error: 'NOT_FOUND' }, 404);
});

adminsRouter.get('/admin/people', (c) => {
  const me = signedIn(c);
  return me ? c.json({ people: listPeople(me) }) : c.json(NOT_SIGNED_IN, 401);
});

adminsRouter.post('/admin/people', async (c) => {
  const me = signedIn(c);
  if (!me) return c.json(NOT_SIGNED_IN, 401);
  if (!me.person.owner) return c.json(OWNER_ONLY, 403);
  if (!isFreshCaller(me)) return c.json(FRESH_REQUIRED, 403);
  const name = cleanPersonName((await body<{ name: unknown }>(c)).name);
  if (!name) return c.json({ error: 'NAME_REQUIRED' }, 400);
  const added = addPerson(me.person, name);
  return c.json({ person: who(added), ...makeInvite(me.person, added) }, 201);
});

adminsRouter.post('/admin/people/:id/invite', (c) => {
  const me = signedIn(c);
  if (!me) return c.json(NOT_SIGNED_IN, 401);
  if (!me.person.owner) return c.json(OWNER_ONLY, 403);
  if (!isFreshCaller(me)) return c.json(FRESH_REQUIRED, 403);
  const target = findPerson(c.req.param('id'));
  if (!target || target.owner) return c.json({ error: 'NOT_FOUND' }, 404);
  return c.json(makeInvite(me.person, target), 201);
});

adminsRouter.delete('/admin/people/:id', (c) => {
  const me = signedIn(c);
  if (!me) return c.json(NOT_SIGNED_IN, 401);
  if (!me.person.owner) return c.json(OWNER_ONLY, 403);
  if (!isFreshCaller(me)) return c.json(FRESH_REQUIRED, 403);
  return removePerson(me.person, c.req.param('id')) ? c.body(null, 204) : c.json({ error: 'NOT_FOUND' }, 404);
});

adminsRouter.delete('/admin/sessions/:id', (c) => {
  const me = signedIn(c);
  if (!me) return c.json(NOT_SIGNED_IN, 401);
  const id = c.req.param('id');
  // Your own devices sign out without a fingerprint: losing access is never the risk.
  const own = listPeople(me).find((p) => p.me)?.sessions.some((s) => s.id === id);
  if (!own && !isFreshCaller(me)) return c.json(FRESH_REQUIRED, 403);
  const r = removeSession(me, id);
  if (r === 'ok') return c.body(null, 204);
  return r === 'not-found' ? c.json({ error: 'NOT_FOUND' }, 404) : c.json(OWNER_ONLY, 403);
});

adminsRouter.get('/admin/log', async (c) => {
  if (!signedIn(c)) return c.json(NOT_SIGNED_IN, 401);
  return c.json({ entries: await adminLog() });
});
