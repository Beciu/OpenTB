import { test, expect } from '@playwright/test';

// Opens the main screens, fails on uncaught page errors, and saves a
// screenshot of each to e2e/screenshots/<project>/ for visual review.
const pages = [
  ['map', '/'],
  ['lines', '/lines'],
  ['alerts', '/alerts'],
  ['report', '/report'],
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

// Bookmarks and installed apps still hold the AC tab's earlier addresses.
for (const old of ['/ac-report', '/faulty']) {
  test(`${old} leads to /report`, async ({ page }) => {
    await page.goto(old);
    await expect(page).toHaveURL(/\/report$/);
    await expect(page.locator('a[href="/report"][aria-current="page"]').first()).toBeAttached();
  });
}
