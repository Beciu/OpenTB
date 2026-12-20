import { test, expect } from '@playwright/test';
import { SEEN_ID } from './seenId';

// What's New card as a device coming from 0.6.0 sees it, in English and Romanian.
for (const lang of ['en', 'ro'] as const) {
  test(`whats new ${lang}`, async ({ page }, info) => {
    await page.addInitScript((l) => {
      localStorage.setItem('opentb-whats-new-seen', '0.6.0');
      localStorage.setItem('opentb-settings', JSON.stringify({ state: { language: l }, version: 1 }));
    }, lang);
    await page.goto('/lines');
    const name = page.locator('[role=dialog] input').first();
    await name.waitFor({ timeout: 5000 }).catch(() => {});
    if (await name.isVisible().catch(() => false)) { await name.fill('Test'); await page.keyboard.press('Enter'); }
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `e2e/screenshots/${info.project.name}/whatsnew-${lang}.png` });
  });
}

// Lines marked for admins show only to admins, in the changelog as well.
for (const admin of [false, true]) {
  test(`changelog ${admin ? 'shows' : 'hides'} admin lines ${admin ? 'to' : 'from'} ${admin ? 'an admin' : 'others'}`, async ({ page }) => {
    await page.addInitScript((seen) => {
      localStorage.setItem('opentb-whats-new-seen', seen);
      localStorage.setItem('opentb-settings', JSON.stringify({ state: { deviceName: 'Test', deviceNameConfirmed: true }, version: 1 }));
    }, SEEN_ID);
    await page.route('**/api/v1/admin/me', (r) => r.fulfill({ json: { admin, name: admin ? 'Test' : null } }));
    await page.goto('/settings/changelog');
    // A line everyone sees, from the same version, so the list is there.
    const v061 = page.getByRole('region', { name: 'Version 0.6.1' });
    await expect(v061.getByText(/list of AC or heating reports could open too high/)).toBeVisible();
    // Settled first: the admin check answers after the list is drawn.
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(300);
    expect(await v061.getByText(/One passkey is enough/).count()).toBe(admin ? 1 : 0);
  });
}
