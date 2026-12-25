import { test, expect, type Page } from '@playwright/test';
import { SEEN_ID } from './seenId';
import { catchAppMessages } from './fakeApp';

// In the Android app the rider can have OpenTB's SMS dialog remember Send
// or Messages app (android SmsTicket). The Tickets panel then says what a
// tap on a code does and offers to bring the question back
// ("sms/askagain"). The app is faked here: its user agent, and
// window.prompt answering the "opentb-app:" questions as SmsTicket does.
test.use({ userAgent: 'Mozilla/5.0 (Android 16) OpenTBAndroid/0.6.3' });

async function openSms(page: Page, remembered: string) {
  await catchAppMessages(page);
  await page.addInitScript(([v, r]) => {
    localStorage.setItem('opentb-whats-new-seen', v);
    const w = window as unknown as { __remembered: string };
    w.__remembered = r;
    window.prompt = (q?: string) => {
      const path = String(q ?? '').replace(/^opentb-app:/, '');
      if (path === 'sms/remembered') return w.__remembered;
      if (path === 'sms/askagain') { w.__remembered = 'none'; return 'ok'; }
      return null;
    };
  }, [SEEN_ID, remembered]);
  await page.goto('/');
  const name = page.getByPlaceholder(/phone/i);
  await name.waitFor({ timeout: 5000 }).catch(() => {});
  if (await name.isVisible().catch(() => false)) { await name.fill('Test'); await page.getByRole('button', { name: 'Save' }).click(); }
  await page.getByRole('button', { name: 'Buy a ticket' }).click();
  await page.getByRole('button', { name: 'Buy by SMS' }).click();
}

for (const [mode, text] of [
  ['send', 'OpenTB sends the SMS as soon as you tap a code'],
  ['messages', 'Your SMS app opens as soon as you tap a code'],
] as const) {
  test(`remembered ${mode}: the panel says so and can ask again`, async ({ page }) => {
    await openSms(page, mode);
    await expect(page.getByText(text)).toBeVisible();
    await page.getByRole('button', { name: 'Ask me first each time' }).click();
    await expect(page.getByText(text)).toHaveCount(0);
    await expect(page.getByText('Tap a code: OpenTB asks you first')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __remembered: string }).__remembered)).toBe('none');
  });
}
