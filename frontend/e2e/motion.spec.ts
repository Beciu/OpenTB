import { test, expect, type Page } from '@playwright/test';
import { SEEN_ID } from './seenId';

// Live vehicles drive along their line between two positions, and people
// who used OpenTB before that are asked once what they think of it
// (components/vehicleDrive, MotionRating). The server is faked: line 627
// goes east along one street, turns a corner and goes south to the stop.
const STOP = { stop_id: '12476', stop_name: 'M Nicolae Teclu', stop_lat: 44.4030, stop_lon: 26.1960, classes: ['bus'] };
const CORNER = [44.4070, 26.1960];
const PATH = [[44.4070, 26.1860], CORNER, [44.4020, 26.1960]];
const FIRST = [44.4070, 26.1952];   // 64 m before the corner
const SECOND = [44.4064, 26.1960];  // 66 m after it

const state = (more: object = {}) => JSON.stringify({ state: { deviceName: 'Maria', deviceNameConfirmed: true, ...more }, version: 1 });

async function fake(page: Page, opts: { rating?: object | null; seen?: string | null; settings?: string | null; admin?: boolean } = {}) {
  const { rating = null, seen = SEEN_ID, settings = state(), admin = false } = opts;
  await page.addInitScript(([r, s, st]) => {
    if (sessionStorage.getItem('set')) return;
    sessionStorage.setItem('set', '1');
    if (s) localStorage.setItem('opentb-whats-new-seen', s);
    if (st) localStorage.setItem('opentb-settings', st);
    if (r) localStorage.setItem('opentb-motion-rating', r);
  }, [rating && JSON.stringify(rating), seen, settings] as const);
  const bus = { at: FIRST };
  await page.route('**/api/v1/**', (r) => r.fulfill({ status: 404, json: { error: 'NOT_FAKED' } }));
  await page.route('**/api/v1/access', (r) => r.fulfill({ json: { access: 'ok', invite_only: false } }));
  await page.route('**/api/v1/admin/me', (r) => r.fulfill({ json: { admin, person: null, session: null, passkeys: 0, passkeys_here: 0, unclaimed: false } }));
  await page.route('**/api/v1/stops', (r) => r.fulfill({ json: [STOP] }));
  await page.route('**/api/v1/routes/942/shape**', (r) => r.fulfill({ json: { tour: PATH, retour: [...PATH].reverse(), source: 'info_stb' } }));
  await page.route('**/api/v1/stops/12476/arrivals**', (r) => {
    const now = Math.floor(Date.now() / 1000);
    const [lat, lon] = bus.at;
    return r.fulfill({ json: {
      stop: STOP, source: 'both', now_unix: now, from_unix: now, to_unix: now + 3600, primary_down: null,
      lines: [{
        id: '942', name: '627', class: 'bus', color: '#1D71B8', direction: 0, direction_name: 'Dristorului',
        has_disability: true, operator: 'stbsa', group: null,
        capabilities: { live_vehicles: true, live_eta: true, passenger_count: true, ac_tracking: true },
        vehicles_upcoming: [
          { arriving_time: 120, arriving_unix: now + 120, is_live: true, fleet: '6241', model: 'M-Benz Citaro EURO 4',
            passenger_sensor: 'equipped', on_board: null, ac: 'equipped', plate: 'B-04-LJX', step_free: true, distance_m: 500, lat, lon },
        ],
      }],
    } });
  });
  return bus;
}

// The marker's place on the page, relative to the stop's circle: the
// camera may move the map, so distances are measured to the first spot.
const box = (page: Page) => page.locator('.opentb-bus-wrapper').evaluate((el) => {
  const m = /translate3d\(([-\d.]+)px, ([-\d.]+)px/.exec((el as HTMLElement).style.transform)!;
  return { x: Number(m[1]), y: Number(m[2]) };
});

for (const motion of ['route', 'glide', 'off'] as const) {
  test(`vehicle movement: ${motion}`, async ({ page }) => {
    test.setTimeout(60_000);
    const bus = await fake(page, { settings: JSON.stringify({ state: { deviceName: 'Maria', deviceNameConfirmed: true, vehicleMotion: motion, mapApproach: true }, version: 2 }) });
    await page.goto('/?stop=12476');
    await expect(page.locator('.opentb-bus-wrapper')).toHaveCount(1, { timeout: 15_000 });
    await page.waitForTimeout(2500);
    const from = await box(page);
    bus.at = SECOND;
    // Sampled in the page for 18 s: the second position comes within 10 s.
    const seen = await page.locator('.opentb-bus-wrapper').evaluate(async (el) => {
      const out: { t: number; x: number; y: number }[] = [];
      const t0 = performance.now();
      while (performance.now() - t0 < 18_000) {
        const m = /translate3d\(([-\d.]+)px, ([-\d.]+)px/.exec((el as HTMLElement).style.transform)!;
        out.push({ t: performance.now() - t0, x: Number(m[1]), y: Number(m[2]) });
        await new Promise((r) => setTimeout(r, 100));
      }
      return out;
    });
    const steps = seen.filter((p, i) => i > 0 && (Math.abs(p.x - seen[i - 1].x) > 0.05 || Math.abs(p.y - seen[i - 1].y) > 0.05));
    console.log(motion, 'moved in', steps.length, 'samples, ms', steps.length ? steps.at(-1)!.t - steps[0].t : 0, 'from', from, 'to', seen.at(-1));
    if (motion === 'off') { expect(steps.length).toBe(1); return; }
    const lasted = steps.at(-1)!.t - steps[0].t;
    if (motion === 'glide') { expect(steps.length).toBeGreaterThan(2); expect(lasted).toBeLessThan(2000); return; }
    // Still moving seconds later, east first and then south: round the corner.
    expect(lasted).toBeGreaterThan(5000);
    const east = Math.max(...seen.map((p) => p.x)) - from.x;
    const turned = seen.find((p) => p.y - from.y > 0.5)!;
    expect(turned.x - from.x).toBeGreaterThan(east * 0.9);
  });
}

test('someone who used it before is asked after 20 minutes, once', async ({ page }, info) => {
  test.setTimeout(60_000);
  const sent: unknown[] = [];
  await fake(page, { rating: { state: 'counting', usedMs: 20 * 60_000 - 3000 } });
  await page.route('**/api/v1/motion-ratings', (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ status: 201, json: { ok: true } }); });
  await page.goto('/?stop=12476');
  await expect(page.locator('.opentb-bus-wrapper')).toHaveCount(1, { timeout: 15_000 });
  const dialog = page.getByRole('dialog', { name: 'How do you like the new vehicle movement?' });
  // Not at once: the last 3 seconds of the 20 minutes, then 10 of watching.
  await page.waitForTimeout(6000);
  await expect(dialog).toBeHidden();
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  // The little bus in the header drives off along its line.
  const ride = () => dialog.locator('.opentb-ride').evaluate((el) => el.getBoundingClientRect().x);
  const start = await ride();
  await page.waitForTimeout(1500);
  expect(await ride()).toBeGreaterThan(start + 20);
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}/rating.png` });
  await dialog.getByRole('button', { name: '4 out of 5' }).click();
  await expect(dialog.getByText('Thank you!')).toBeVisible();
  await page.waitForTimeout(450);
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}/rating-thanks.png` });
  await expect(dialog).toBeHidden({ timeout: 5000 });
  expect(sent).toEqual([{ score: 4 }]);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('opentb-motion-rating')!).state)).toBe('done');
});

test('in Romanian, on the light theme; "later" sends nothing and asks again 10 minutes of use later', async ({ page }, info) => {
  test.setTimeout(90_000);
  let sent = 0;
  await fake(page, { rating: { state: 'counting', usedMs: 20 * 60_000 }, settings: state({ language: 'ro', theme: 'light' }) });
  await page.route('**/api/v1/motion-ratings', (r) => { sent++; return r.fulfill({ status: 201, json: { ok: true } }); });
  await page.goto('/?stop=12476');
  const dialog = page.getByRole('dialog', { name: 'Îți place noua mișcare a vehiculelor?' });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}/rating-ro-light.png` });
  await dialog.getByRole('button', { name: 'Amintește-mi mai târziu' }).click();
  await expect(dialog).toBeHidden();
  expect(sent).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('opentb-motion-rating')!))).toEqual({ state: 'counting', usedMs: 10 * 60_000 });
  // Not again while they keep watching; on a later start, with the 10
  // minutes used up (lib/motionRating.test.ts counts them), it is back.
  await page.waitForTimeout(12_000);
  await expect(dialog).toBeHidden();
  await page.addInitScript(() => localStorage.setItem('opentb-motion-rating', '{"state":"counting","usedMs":1200000}'));
  await page.goto('/?stop=12476');
  await expect(dialog).toBeVisible({ timeout: 30_000 });
});

test('an admin is not asked', async ({ page }) => {
  await fake(page, { rating: { state: 'counting', usedMs: 20 * 60_000 }, admin: true });
  const checked = page.waitForResponse((r) => r.url().includes('/admin/me') && Date.now() - opened > 9000, { timeout: 25_000 });
  const opened = Date.now();
  await page.goto('/?stop=12476');
  await expect(page.locator('.opentb-bus-wrapper')).toHaveCount(1, { timeout: 15_000 });
  await checked;
  await page.waitForTimeout(1500);
  await expect(page.getByRole('dialog', { name: 'How do you like the new vehicle movement?' })).toBeHidden();
  // Looked at again after 10 more minutes of use, in case they stop being one.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('opentb-motion-rating')!))).toEqual({ state: 'counting', usedMs: 10 * 60_000 });
});

test('a new device is never asked, one from before is counted', async ({ page, browser }) => {
  await fake(page, { seen: null, settings: null });
  await page.goto('/lines');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('opentb-motion-rating') ?? '{}').state)).toBe('never');
  const other = await browser.newPage();
  await fake(other, { seen: '0.6.3', settings: state() });
  await other.goto(`${new URL(page.url()).origin}/lines`);
  await expect.poll(() => other.evaluate(() => JSON.parse(localStorage.getItem('opentb-motion-rating') ?? '{}').state)).toBe('counting');
  await other.close();
});

test('the setting has three positions, and the old choice carries over', async ({ page }, info) => {
  await fake(page, { settings: state({ vehicleGlide: false }) });
  await page.goto('/settings/map');
  const row = page.locator('[data-setting="Smooth vehicle movement"]');
  const buttons = row.getByRole('button');
  await expect(buttons).toHaveText(['On route', 'Glide', 'Off']);
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('opentb-settings')!).state.vehicleMotion);
  await buttons.nth(0).click();
  expect(await kept()).toBe('route');
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}/motion-setting.png` });
  await buttons.nth(2).click();
  expect(await kept()).toBe('off');
});

test('admins see the scores', async ({ page }, info) => {
  await fake(page);
  await page.route('**/api/v1/admin/me', (r) => r.fulfill({ json: { admin: true, person: { id: 'p', name: 'Ana', owner: true }, session: null, passkeys: 1, passkeys_here: 1, unclaimed: false } }));
  const names = ['Maria', 'Andrei’s phone', 'Tableta din bucătărie', null, 'Ioana', 'Radu', 'Elena'];
  const scores = [5, 4, 5, 2, 5, 4, 3];
  await page.route('**/api/v1/admin/motion-ratings', (r) => r.fulfill({ json: {
    total: 7, average: 4, counts: [0, 1, 1, 2, 3],
    items: scores.map((score, i) => ({ at: `2026-12-2${8 - i}T10:1${i}:00Z`, device_id: `abcdef${i}`.repeat(3), device_name: names[i], app: i % 2 ? 'android 0.6.3' : 'web 0.6.3', score })),
  } }));
  await page.goto('/settings/ratings');
  await expect(page.getByRole('region', { name: 'Average score' })).toContainText('4.0');
  await expect(page.getByText('7 answers', { exact: true })).toBeVisible();
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}/ratings-admin.png` });
});
