// Admin people and their clients (services/admins).
//   GET    /admin/me             is this device an admin, how, and may it claim the server
//   POST   /admins/claim         {name}: the first person, from the server's own network
//   POST   /admins/redeem        {code}: a link code joins this client to its person
// Admins only (the /admin/* guard in routes/devices):
//   GET    /admin/people         everyone and their clients
//   POST   /admin/link           {person?}: a link code for yourself, or (owner) for someone
//   GET    /admin/links          your link codes (owner: everyone's): time left, who used each
//   DELETE /admin/links/:id      deletes one (a live one stops working)
//   POST   /admin/people         {name}: (owner) a new admin, with a link code for them
//   DELETE /admin/people/:id     (owner) removes an admin
//   DELETE /admin/clients/:id    removes a client: yours, or (owner) anyone's
//   GET    /admin/log            the activity log, newest first
// The client's key comes back once, from claim and redeem; it is sent as
// X-OpenTB-Admin on admin calls after that.

import { Hono, type Context } from 'hono';
import { config } from '../config.js';
import { adminAccess, fromOwnNetwork } from '../services/admin.js';
import {
  type Caller, addPerson, adminLog, claimOwner, cleanPersonName, findPerson, listPeople, makeLink,
  deleteLink, listLinks, missed, redeemLink, removeClient, removePerson, tooManyMisses, unclaimed,
} from '../services/admins.js';

export const adminsRouter = new Hono();

const who = (p: { id: string; name: string; owner: boolean }) => ({ id: p.id, name: p.name, owner: p.owner });

adminsRouter.get('/admin/me', async (c) => {
  const access = await adminAccess(c);
  const own = await fromOwnNetwork(c);
  return c.json({
    admin: access !== null,
    via: access?.caller ? 'person' : access?.lan ? 'lan' : null,
    person: access?.caller ? who(access.caller.person) : null,
    client: access?.caller ? access.caller.client.id : null,
    can_claim: unclaimed() && own,
    own_network: own,
    lan_admin: config.adminLan,
  });
});

adminsRouter.post('/admins/claim', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null;
  const name = cleanPersonName(body?.name);
  if (!name) return c.json({ error: 'NAME_REQUIRED' }, 400);
  if (!unclaimed()) return c.json({ error: 'ALREADY_CLAIMED' }, 409);
  if (!(await fromOwnNetwork(c))) return c.json({ error: 'OWN_NETWORK_ONLY' }, 403);
  const done = claimOwner(c, name);
  if (!done) return c.json({ error: 'ALREADY_CLAIMED' }, 409);
  return c.json({ key: done.key, person: who(done.person) }, 201);
});

adminsRouter.post('/admins/redeem', async (c) => {
  if (tooManyMisses(c)) return c.json({ error: 'TOO_MANY_TRIES' }, 429);
  const body = (await c.req.json().catch(() => null)) as { code?: unknown } | null;
  const done = typeof body?.code === 'string' ? redeemLink(c, body.code) : null;
  if (!done) { missed(c); return c.json({ error: 'CODE_INVALID' }, 404); }
  return c.json({ key: done.key, person: who(done.person) }, 201);
});

// The rest needs a person: ADMIN_LAN admins see the pages but have none.
async function person(c: Context): Promise<Caller> {
  return (await adminAccess(c))?.caller ?? null;
}
const PERSON_ONLY = { error: 'PERSON_ONLY' } as const;

adminsRouter.get('/admin/people', async (c) => {
  const me = await person(c);
  return me ? c.json({ people: listPeople(me) }) : c.json(PERSON_ONLY, 403);
});

adminsRouter.post('/admin/link', async (c) => {
  const me = await person(c);
  if (!me) return c.json(PERSON_ONLY, 403);
  const body = (await c.req.json().catch(() => null)) as { person?: unknown } | null;
  const forId = typeof body?.person === 'string' ? body.person : me.person.id;
  const target = findPerson(forId);
  if (!target) return c.json({ error: 'NOT_FOUND' }, 404);
  if (target.id !== me.person.id && !me.person.owner) return c.json({ error: 'OWNER_ONLY' }, 403);
  return c.json(makeLink(target, me.person), 201);
});

adminsRouter.get('/admin/links', async (c) => {
  const me = await person(c);
  return me ? c.json({ links: listLinks(me) }) : c.json(PERSON_ONLY, 403);
});

adminsRouter.delete('/admin/links/:id', async (c) => {
  const me = await person(c);
  if (!me) return c.json(PERSON_ONLY, 403);
  const r = deleteLink(me, c.req.param('id'));
  if (r === 'ok') return c.body(null, 204);
  return r === 'not-found' ? c.json({ error: 'NOT_FOUND' }, 404) : c.json({ error: 'OWNER_ONLY' }, 403);
});

adminsRouter.post('/admin/people', async (c) => {
  const me = await person(c);
  if (!me) return c.json(PERSON_ONLY, 403);
  if (!me.person.owner) return c.json({ error: 'OWNER_ONLY' }, 403);
  const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null;
  const name = cleanPersonName(body?.name);
  if (!name) return c.json({ error: 'NAME_REQUIRED' }, 400);
  const added = addPerson(me.person, name);
  return c.json({ person: who(added), ...makeLink(added, me.person) }, 201);
});

adminsRouter.delete('/admin/people/:id', async (c) => {
  const me = await person(c);
  if (!me) return c.json(PERSON_ONLY, 403);
  if (!me.person.owner) return c.json({ error: 'OWNER_ONLY' }, 403);
  return removePerson(me.person, c.req.param('id')) ? c.body(null, 204) : c.json({ error: 'NOT_FOUND' }, 404);
});

adminsRouter.delete('/admin/clients/:id', async (c) => {
  const me = await person(c);
  if (!me) return c.json(PERSON_ONLY, 403);
  const r = removeClient(me.person, c.req.param('id'));
  if (r === 'ok') return c.body(null, 204);
  if (r === 'not-found') return c.json({ error: 'NOT_FOUND' }, 404);
  return c.json({ error: r === 'not-allowed' ? 'OWNER_ONLY' : 'LAST_OWNER_CLIENT' }, 409);
});

adminsRouter.get('/admin/log', async (c) => {
  if (!(await person(c))) return c.json(PERSON_ONLY, 403);
  return c.json({ entries: await adminLog() });
});
