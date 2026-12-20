import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Who may use the server (components/AccessGate, AccessAdmin): a new
// device types a user invite, a device asked for a new name reads the
// admin's message and gives one, and admins make invites and keys.
// The server is faked.

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string;

async function seen(page: Page, name = '') {
  await page.addInitScript(([v, n]) => {
    localStorage.setItem('opentb-whats-new-seen', v);
    if (n) localStorage.setItem('opentb-settings', JSON.stringify({ state: { deviceName: n, deviceNameConfirmed: true }, version: 1 }));
  }, [VERSION, name] as const);
}

test('a new device joins with an invite link', async ({ page }, info) => {
  let access = 'invite';
  let redeemed: unknown = null;
  await page.route('**/api/v1/access', (r) => r.fulfill({ json: { access, invite_only: true } }));
  await page.route('**/api/v1/access/redeem', async (r) => {
    redeemed = r.request().postDataJSON();
    access = 'ok';
    await r.fulfill({ json: { ok: true, name: 'Maria phone' } });
  });
  await seen(page);
  await page.goto('/lines#opentb-invite=ABCD-EFGH-JKLM');
  const dialog = page.getByRole('dialog', { name: 'You need an invite' });
  await expect(dialog).toBeVisible();
  // The link filled in the code, and left the address.
  await expect(dialog.getByLabel('Invite code')).toHaveValue('ABCD-EFGH-JKLM');
  expect(page.url()).not.toContain('opentb-invite');
  // The usual name dialog waits behind it.
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await dialog.getByLabel('Device name').fill('Maria phone');
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}/access-invite.png` });
  await dialog.getByRole('button', { name: 'Join' }).click();
  await expect(dialog).toBeHidden();
  expect(redeemed).toEqual({ code: 'ABCD-EFGH-JKLM', name: 'Maria phone' });
});

test('a wrong invite says why', async ({ page }) => {
  await page.route('**/api/v1/access', (r) => r.fulfill({ json: { access: 'invite', invite_only: true } }));
  await page.route('**/api/v1/access/redeem', (r) => r.fulfill({ status: 400, json: { error: 'CODE_INVALID' } }));
  await seen(page);
  await page.goto('/lines');
  await page.getByLabel('Invite code').fill('AAAA-BBBB-CCCC');
  await page.getByLabel('Device name').fill('Test');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByRole('alert')).toContainText('may have been used already');
});

test('a device asked for a new name shows the message until it gives one', async ({ page }, info) => {
  let access = 'rename';
  let posted: { name?: string } | null = null;
  await page.route('**/api/v1/access', (r) => r.fulfill({
    json: access === 'rename' ? { access, invite_only: true, message: 'Please use a name we can recognise, like your first name.', by: 'Ana' } : { access, invite_only: true },
  }));
  await page.route('**/api/v1/devices', async (r) => {
    // Like the server: the app sends its old name again as it opens, and
    // only a different one ends the request.
    const body = r.request().postDataJSON() as { name?: string };
    if (body.name?.toLowerCase() !== 'xx') { posted = body; access = 'ok'; }
    await r.fulfill({ status: 204 });
  });
  await seen(page, 'xx');
  await page.goto('/lines');
  const dialog = page.getByRole('dialog', { name: 'Give this device a new name' });
  await expect(dialog).toContainText('Please use a name we can recognise');
  await expect(dialog).toContainText('Ana wrote:');
  const save = dialog.getByRole('button', { name: 'Save' });
  // The same name, in other letters, is not a new one.
  await dialog.getByLabel('Device name').fill('XX');
  await expect(save).toBeDisabled();
  await dialog.getByLabel('Device name').fill('Andrei');
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}/access-rename.png` });
  await save.click();
  await expect(dialog).toBeHidden();
  expect(posted).toMatchObject({ name: 'Andrei' });
});

test('an admin makes an invite and a key', async ({ page }, info) => {
  await page.route('**/api/v1/admin/me', (r) => r.fulfill({ json: {
    admin: true, person: { id: 'p1', name: 'Ana', owner: true },
    session: { id: 's1', how: 'passkey', fresh: true, until: '2027-01-01T00:00:00Z' }, passkeys: 1, passkeys_here: 1, unclaimed: false,
  } }));
  await page.route('**/api/v1/admin/people', (r) => r.fulfill({ json: { people: [] } }));
  await page.route('**/api/v1/admin/access', (r) => r.fulfill({ json: {
    invites: [{ id: 'i1', by: 'Ana', created: '2026-12-19T10:00:00Z', expires_at: '2026-12-26T10:00:00Z' }],
    keys: [{ id: 'k1', label: 'LED board', by: 'Ana', created: '2026-12-19T10:00:00Z', last_used: '2026-12-20T09:30:00Z' }],
    renames: [{ device: 'w'.repeat(20), name: 'xx', message: 'Use your first name.', by: 'Ana', at: '2026-12-20T09:00:00Z' }],
  } }));
  await page.route('**/api/v1/admin/access/invites', (r) => r.fulfill({ status: 201, json: { id: 'i2', code: 'WXYZ-2345-6789', expires_at: '2026-12-27T10:00:00Z' } }));
  await page.route('**/api/v1/admin/access/keys', (r) => r.fulfill({ status: 201, json: { id: 'k2', key: 'otb_test', header: 'X-OpenTB-Key' } }));
  await seen(page, 'Test');
  await page.goto('/settings/admins');
  await expect(page.getByText('Open invite, made by Ana')).toBeVisible();
  await expect(page.getByText('Use your first name.')).toBeVisible();
  await page.getByRole('button', { name: 'New invite' }).click();
  await expect(page.getByText('WXYZ-2345-6789')).toBeVisible();
  await page.getByLabel('What the key is for').fill('Kitchen board');
  await page.getByRole('button', { name: 'Make a key' }).click();
  await expect(page.getByText('otb_test')).toBeVisible();
  await page.getByText('Invites for new devices').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}/access-admin.png`, fullPage: true });
});
