import type { Page } from '@playwright/test';

// Stands in for the Android app: collects the page's opentb-app:// messages
// (lib/androidApp, tellApp) instead of letting the browser open them, as
// MainActivity does. Firefox leaves such an address loading for ever now and
// then, and every check after it waits for that. Call before page.goto;
// returns what was sent so far.
const SEND = 'window.location.href = `opentb-app://${p}`';
export async function catchAppMessages(page: Page): Promise<() => Promise<string[]>> {
  await page.route('**/src/lib/androidApp.ts*', async (route) => {
    const response = await route.fetch();
    const code = await response.text();
    if (!code.includes(SEND)) throw new Error('tellApp changed: update e2e/fakeApp.ts');
    await route.fulfill({ response, body: code.replace(SEND, '(window.__sent ??= []).push(`opentb-app://${p}`)') });
  });
  return () => page.evaluate(() => (window as unknown as { __sent?: string[] }).__sent ?? []);
}
