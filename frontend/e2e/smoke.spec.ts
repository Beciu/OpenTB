import { test, expect } from '@playwright/test';

// Opens the main screens, fails on uncaught page errors, and saves a
// screenshot of each to e2e/screenshots/<project>/ for visual review.
const pages = [
  ['map', '/'],
  ['lines', '/lines'],
  ['alerts', '/alerts'],
  ['ac-report', '/ac-report'],
  ['settings', '/settings'],
  ['guide', '/guide'],
] as const;

for (const [name, path] of pages) {
  test(`${name} renders`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('#root')).not.toBeEmpty();
    await page.screenshot({ path: `e2e/screenshots/${info.project.name}/${name}.png`, fullPage: true });
    expect(errors).toEqual([]);
  });
}
