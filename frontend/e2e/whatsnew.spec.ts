import { test } from '@playwright/test';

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
