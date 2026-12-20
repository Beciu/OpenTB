import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  accessOf, cancelRename, cancelUserInvite, grantDevice, initAccess, listAccess, makeAccessKey, makeUserInvite,
  noteRenamed, redeemUserInvite, renameRequest, requestRename, revokeAccessKey,
} from './access.js';

const OLD = 'w'.repeat(20);
const NEW = 'a'.repeat(20);
let dir = '';

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opentb-access-'));
  await initAccess({ dir, existing: [OLD] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('who may use the server', () => {
  it('lets devices that used it before in, and asks a new one for an invite', () => {
    expect(accessOf({ device: OLD })).toBe('ok');
    expect(accessOf({ device: NEW })).toBe('invite');
    expect(accessOf({ device: null })).toBe('invite');
  });
  it('lets an admin and a valid key in', () => {
    expect(accessOf({ device: NEW, admin: true })).toBe('ok');
    const { key } = makeAccessKey('Ana', 'LED board');
    expect(accessOf({ device: null, key })).toBe('ok');
    expect(accessOf({ device: null, key: key + 'x' })).toBe('invite');
  });
  it('remembers what it granted across a restart', async () => {
    grantDevice(NEW, 'admin');
    await initAccess({ dir, existing: [] });
    expect(accessOf({ device: NEW })).toBe('ok');
    expect(accessOf({ device: OLD })).toBe('ok');
  });
});

describe('user invites', () => {
  it('work once', () => {
    const { code } = makeUserInvite('Ana');
    expect(redeemUserInvite(code.toLowerCase().replace(/-/g, ''), NEW)).toBe(true);
    expect(accessOf({ device: NEW })).toBe('ok');
    expect(redeemUserInvite(code, 'b'.repeat(20))).toBe(false);
  });
  it('expire after 7 days', () => {
    const { code } = makeUserInvite('Ana', Date.now() - 8 * 86_400_000);
    expect(redeemUserInvite(code, NEW)).toBe(false);
  });
  it('can be cancelled', () => {
    const { code, id } = makeUserInvite('Ana');
    expect(listAccess().invites.map((i) => i.id)).toContain(id);
    cancelUserInvite(id);
    expect(redeemUserInvite(code, NEW)).toBe(false);
  });
});

describe('access keys', () => {
  it('stop working once revoked', () => {
    const { key, id } = makeAccessKey('Ana', 'LED board');
    expect(listAccess().keys[0]).toMatchObject({ id, label: 'LED board' });
    revokeAccessKey(id);
    expect(accessOf({ device: null, key })).toBe('invite');
  });
});

describe('rename requests', () => {
  it('block the device until it takes a new name', () => {
    requestRename('Ana', OLD, 'Please use your real name.', 'Phone');
    expect(accessOf({ device: OLD })).toBe('rename');
    expect(renameRequest(OLD)?.message).toBe('Please use your real name.');
    expect(noteRenamed(OLD, 'phone')).toBe(false);   // the same name, other case
    expect(accessOf({ device: OLD })).toBe('rename');
    expect(noteRenamed(OLD, 'Maria’s phone')).toBe(true);
    expect(accessOf({ device: OLD })).toBe('ok');
  });
  it('can be taken back', () => {
    requestRename('Ana', OLD, 'Rename, please.', 'Phone');
    cancelRename(OLD);
    expect(accessOf({ device: OLD })).toBe('ok');
  });
  it('even an admin device has to answer one', () => {
    requestRename('Ana', OLD, 'Rename, please.', 'Phone');
    expect(accessOf({ device: OLD, admin: true })).toBe('rename');
  });
});
