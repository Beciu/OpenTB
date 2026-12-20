import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The server has an owner or not, and the caller is an admin or not:
// both faked, so the gate can be tried alone.
const fake = vi.hoisted(() => {
  // The route files load the database module, which wants an address; no test here queries it.
  process.env.DATABASE_URL ??= 'postgresql://test:test@127.0.0.1:1/test';
  return { claimed: true };
});
vi.mock('../services/admins.js', () => ({
  callerOf: (c: { req: { header: (n: string) => string | undefined } }) =>
    c.req.header('x-test-admin') ? { person: { id: 'p1', name: 'Ana', owner: true } } : null,
  unclaimed: () => !fake.claimed,
  adminAudit: () => undefined,
  missed: () => undefined,
  tooManyMisses: () => false,
}));
// Only this device has a name (every phone names itself before it does anything else).
const NAMED = 'n'.repeat(20);
vi.mock('../services/devices.js', async (real) => ({
  ...(await real<typeof import('../services/devices.js')>()),
  deviceName: (id: string) => (id === NAMED ? 'Maria' : null),
}));

const { initAccess, makeAccessKey, requestRename } = await import('../services/access.js');
const { accessGate, accessRouter } = await import('./access.js');

const OLD = 'w'.repeat(20);
const NEW = 'a'.repeat(20);
const app = new Hono();
app.use('/api/*', accessGate);
app.route('/api/v1', accessRouter);
app.all('/api/*', (c) => c.text('through'));

const call = async (url: string, headers: Record<string, string> = {}, method = 'GET') => {
  const r = await app.request(url, { method, headers });
  return r.status === 200 ? 'through' : ((await r.json().catch(() => ({}))) as { error?: string }).error ?? r.status;
};
const as = (device: string, more: Record<string, string> = {}) => ({ 'X-OpenTB-Device': device, ...more });

let dir = '';
beforeEach(async () => {
  fake.claimed = true;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opentb-gate-'));
  await initAccess({ dir, existing: [OLD] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('the access gate', () => {
  it('asks a new device for an invite, and lets one that used the server through', async () => {
    expect(await call('/api/v1/stops', as(NEW))).toBe('INVITE_REQUIRED');
    expect(await call('/api/v1/stops')).toBe('INVITE_REQUIRED');
    expect(await call('/api/v1/stops', as(OLD))).toBe('through');
  });

  it('leaves sign-in, invites, the app update check and the exports open', async () => {
    for (const url of ['/api/v1/access', '/api/v1/admin/me', '/api/v1/admins/passkey/start', '/api/v1/app/latest',
      '/api/v1/app/apk/x.apk', '/api/v1/server/identity', '/api/v1/push/inbox', '/api/v1/exports/fleet/2026-W50.csv']) {
      expect(await call(url, as(NEW)), url).toBe('through');
    }
    // Only those: a longer name is not one of them.
    expect(await call('/api/v1/exportsx', as(NEW))).toBe('INVITE_REQUIRED');
    expect(await call('/api/v1/app/latest/x', as(NEW))).toBe('INVITE_REQUIRED');
  });

  it('lets a program with a key through', async () => {
    const { key } = makeAccessKey('Ana', 'LED board');
    expect(await call('/api/v1/stops/1/arrivals', { 'X-OpenTB-Key': key })).toBe('through');
    expect(await call(`/api/v1/stops/1/arrivals?key=${key}`)).toBe('through');
  });

  it('lets an admin through, and keeps their device let in', async () => {
    expect(await call('/api/v1/stops', as(NEW, { 'x-test-admin': '1' }))).toBe('through');
    expect(await call('/api/v1/stops', as(NEW))).toBe('through');
  });

  it('lets in named devices that come while nobody runs the server, so claiming it locks nobody out', async () => {
    fake.claimed = false;
    expect(await call('/api/v1/stops', as(NAMED))).toBe('through');
    // An id with no name (made up by a script) is served, but not kept.
    expect(await call('/api/v1/stops', as(NEW))).toBe('through');
    fake.claimed = true;
    expect(await call('/api/v1/stops', as(NAMED))).toBe('through');
    expect(await call('/api/v1/stops', as(NEW))).toBe('INVITE_REQUIRED');
  });

  it('blocks a device asked for a new name, except for saving one', async () => {
    requestRename('Ana', OLD, 'Use your first name.', 'xx');
    expect(await call('/api/v1/stops', as(OLD))).toBe('RENAME_REQUIRED');
    expect(await call('/api/v1/devices', as(OLD), 'POST')).toBe('through');
  });

  it('keeps the admin pages for admins', async () => {
    expect(await call('/api/v1/admin/access', as(OLD))).toBe('ADMIN_ONLY');
    expect(await call('/api/v1/admin/access/keys/k1', as(OLD), 'DELETE')).toBe('ADMIN_ONLY');
    expect(await call('/api/v1/admin/access', as(OLD, { 'x-test-admin': '1' }))).toBe('through');
    // Signing in stays open.
    expect(await call('/api/v1/admin/me', as(OLD))).toBe('through');
  });
});
