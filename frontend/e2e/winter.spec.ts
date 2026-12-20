import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// What's New stays closed once this version was seen.
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string;

// Winter 2026/27: light snow over the app and a snow globe on a shake
// (components/Snowfall), and vehicles found by number in the map's search
// (components/StopSearch, lib/vehicleSearch). Fake data.

const inSeason = Date.now() < Date.parse('2027-02-01T00:00:00+02:00');

async function open(page: Page, path: string) {
  await page.addInitScript((v) => localStorage.setItem('opentb-whats-new-seen', v), VERSION);
  await page.goto(path);
  const name = page.getByPlaceholder(/phone/i);
  await name.waitFor({ timeout: 5000 }).catch(() => {});
  if (await name.isVisible().catch(() => false)) { await name.fill('Test'); await page.getByRole('button', { name: 'Save' }).click(); }
}

// How many canvas pixels have snow on them.
const snowPixels = (page: Page) => page.evaluate(() => {
  const c = document.querySelector<HTMLCanvasElement>('[data-testid=snowfall]');
  if (!c) return -1;
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
  return n;
});

// A firm back-and-forth, as devicemotion readings 50 ms apart.
const shake = (page: Page) => page.evaluate(async () => {
  for (const x of [0, 22, -22, 22, -22, 22, 0]) {
    window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: { x, y: 0, z: 9.8 }, interval: 50 }));
    await new Promise((r) => setTimeout(r, 50));
  }
});

test.describe('snow', () => {
  test.skip(!inSeason, 'snow ends with January 2027');

  test('falls lightly, and a shake makes a snow globe', async ({ page }, info) => {
    await open(page, '/lines');
    await page.waitForTimeout(1500);
    const light = await snowPixels(page);
    expect(light).toBeGreaterThan(0);
    // It never takes a tap.
    await expect(page.getByTestId('snowfall')).toHaveCSS('pointer-events', 'none');
    await shake(page);
    await page.waitForTimeout(400);
    expect(await snowPixels(page)).toBeGreaterThan(light * 3);
    await page.screenshot({ path: `e2e/screenshots/${info.project.name}/snow-globe.png` });
  });

  test('stays off when the phone asks for less motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, '/lines');
    await page.waitForTimeout(800);
    expect(await snowPixels(page)).toBeLessThanOrEqual(0);
  });

  test('turns off in Settings, Appearance', async ({ page }) => {
    await open(page, '/settings/appearance');
    const row = page.locator('[data-setting="Snow"]');
    await row.getByRole('switch').click();
    await expect(page.getByTestId('snowfall')).toHaveCount(0);
  });
});

test.describe('vehicle search', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/vehicles/catalog**', (r) => r.fulfill({ json: { vehicles: [
      { fleet: '5601', model: 'Yutong U12', class: 'trolleybus', line: '73', live: true, plate: 'B100999' },
      { fleet: '5602', model: 'Yutong U12', class: 'trolleybus', line: '86', live: false, plate: null },
      { fleet: '560', model: null, class: 'unknown', line: null, live: false, plate: null },
    ] } }));
    await page.route('**/api/v1/routes', (r) => r.fulfill({ json: [
      { route_id: '925', route_short_name: '73', route_long_name: '', route_color: '#008D36', route_type: '11', class: 'trolleybus', operator: 'stbsa', alert_aliases: [] },
      { route_id: '930', route_short_name: '86', route_long_name: '', route_color: '#008D36', route_type: '11', class: 'trolleybus', operator: 'stbsa', alert_aliases: [] },
    ] }));
  });

  test('a number lists vehicles, and one opens its line', async ({ page }, info) => {
    await open(page, '/');
    const box = page.getByRole('combobox', { name: 'Search stops and vehicles' });
    // On a narrow phone the bar starts as a round button.
    if (!(await box.isVisible().catch(() => false))) await page.getByRole('button', { name: 'Search stops and vehicles' }).click();
    await box.fill('560');
    const rows = page.getByRole('option');
    await expect(rows.first()).toContainText('Vehicle 560');
    await expect(rows.nth(1)).toContainText('Running now on line 73');
    await expect(rows.nth(2)).toContainText('Last seen on line 86');
    await expect(rows.first()).toHaveAttribute('aria-disabled', 'true');
    await page.screenshot({ path: `e2e/screenshots/${info.project.name}/vehicle-search.png` });
    await rows.nth(1).click();
    await expect(page).toHaveURL(/\/lines\/925(\?|$)/);
  });

  test('stop names still search stops', async ({ page }) => {
    await open(page, '/');
    const box = page.getByRole('combobox', { name: 'Search stops and vehicles' });
    if (!(await box.isVisible().catch(() => false))) await page.getByRole('button', { name: 'Search stops and vehicles' }).click();
    await box.fill('unirii');
    await expect(page.getByText(/Vehicle \d/)).toHaveCount(0);
  });
});
