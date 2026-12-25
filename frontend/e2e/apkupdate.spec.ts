import { test, expect, type Page } from '@playwright/test';
import { catchAppMessages } from './fakeApp';

// The Android app when its server has a newer APK: a bar above the tabs
// offers it, and What's New waits until it is installed. The app is faked
// by its user agent, the server's newest APK by its answer.
const APP = 'Mozilla/5.0 (Android 16) OpenTBAndroid/0.6.3 OpenTBRestart OpenTBServerUpdate';

async function open(page: Page, latest: string, lang = 'en', simple = false) {
  const sent = await catchAppMessages(page);
  await page.addInitScript(([l, s]) => {
    if (!localStorage.getItem('opentb-whats-new-seen')) localStorage.setItem('opentb-whats-new-seen', '0.6.0');
    if (!localStorage.getItem('opentb-settings')) {
      localStorage.setItem('opentb-settings', JSON.stringify({ state: { language: l, deviceName: 'Test', deviceNameConfirmed: true, simpleMode: s }, version: 1 }));
    }
  }, [lang, simple] as const);
  await page.route('**/api/v1/app/latest', (r) => r.fulfill({ json: { version: latest, apks: [{ abi: 'arm64-v8a', version: latest, size: 95_240_382 }] } }));
  await page.goto('/');
  return sent;
}
const bar = (page: Page) => page.getByRole('region', { name: /Update available|Actualizare disponibilă/ });
const card = (page: Page) => page.getByRole('dialog', { name: /What’s new|noutăți|nou/i });

test.describe('in the app', () => {
  test.use({ userAgent: APP });

  for (const lang of ['en', 'ro']) {
    test(`a newer APK: the bar, and no What's New yet (${lang})`, async ({ page }, info) => {
      await open(page, '99.0.0', lang);
      await expect(bar(page)).toBeVisible();
      await expect(bar(page)).toContainText('99.0.0');
      await page.waitForTimeout(800);
      await expect(card(page)).toHaveCount(0);
      await page.screenshot({ path: `e2e/screenshots/${info.project.name}/apk-bar-${lang}.png` });
    });
  }

  test('Later puts it off for a day, also after a restart', async ({ page }) => {
    await open(page, '99.0.0');
    await bar(page).getByRole('button', { name: 'Later' }).click();
    await expect(bar(page)).toHaveCount(0);
    await page.reload();
    await page.waitForTimeout(1200);
    await expect(bar(page)).toHaveCount(0);
    await expect(card(page)).toHaveCount(0);
    await page.evaluate(() => {
      const k = 'opentb-apk-later';
      const v = JSON.parse(localStorage.getItem(k)!);
      localStorage.setItem(k, JSON.stringify({ ...v, at: v.at - 25 * 3600_000 }));
    });
    await page.reload();
    await expect(bar(page)).toBeVisible();
  });

  test('Update asks the app for that version and makes room for the download', async ({ page }) => {
    const sent = await open(page, '99.0.0');
    await bar(page).getByRole('button', { name: 'Update' }).click();
    await expect(bar(page)).toHaveCount(0);
    await expect.poll(sent).toContain('opentb-app://update/install?tag=v99.0.0');
  });

  test("once installed: What's New, no bar", async ({ page }) => {
    await open(page, '0.6.3');
    await expect(card(page)).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
  });

  test('simple mode has the bar too', async ({ page }, info) => {
    await open(page, '99.0.0', 'en', true);
    await expect(bar(page)).toBeVisible();
    await page.screenshot({ path: `e2e/screenshots/${info.project.name}/apk-bar-simple.png` });
  });
});

test("in a browser: What's New as before, no bar", async ({ page }) => {
  await open(page, '99.0.0');
  await expect(card(page)).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
});
