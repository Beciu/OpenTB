import { test, expect } from '@playwright/test';
import { SEEN_ID } from './seenId';

// In the Android app the rider can tick "Don't ask me again" in OpenTB's
// SMS dialog (android SmsTicket). The Tickets panel then says tickets go
// at a tap and offers to bring the question back ("sms/askagain").
// The app is faked here: its user agent, and window.prompt answering the
// "opentb-app:" questions as SmsTicket does.
test.use({ userAgent: 'Mozilla/5.0 (Android 16) OpenTBAndroid/0.6.3' });

test('tickets sent without asking: the panel says so and can ask again', async ({ page }) => {
  await page.addInitScript((v) => {
    localStorage.setItem('opentb-whats-new-seen', v);
    const w = window as unknown as { __noAsk: boolean; __asked: string[] };
    w.__noAsk = true;
    w.__asked = [];
    window.prompt = (q?: string) => {
      const path = String(q ?? '').replace(/^opentb-app:/, '');
      w.__asked.push(path);
      if (path === 'sms/noask') return w.__noAsk ? 'on' : 'off';
      if (path === 'sms/askagain') { w.__noAsk = false; return 'ok'; }
      return null;
    };
  }, SEEN_ID);
  await page.goto('/');
  const name = page.getByPlaceholder(/phone/i);
  await name.waitFor({ timeout: 5000 }).catch(() => {});
  if (await name.isVisible().catch(() => false)) { await name.fill('Test'); await page.getByRole('button', { name: 'Save' }).click(); }

  await page.getByRole('button', { name: 'Buy a ticket' }).click();
  await page.getByRole('button', { name: 'Buy by SMS' }).click();
  await expect(page.getByText('OpenTB sends the SMS as soon as you tap a code')).toBeVisible();
  await page.getByRole('button', { name: 'Ask me first each time' }).click();
  await expect(page.getByText('OpenTB sends the SMS as soon as you tap a code')).toHaveCount(0);
  await expect(page.getByText('Tap a code: OpenTB asks you first')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __noAsk: boolean }).__noAsk)).toBe(false);
});
