import { test, expect } from '@playwright/test';
import { SEEN_ID } from './seenId';

const STOP = { stop_id: '12476', stop_name: 'M Nicolae Teclu', stop_lat: 44.406885, stop_lon: 26.19658, classes: ['bus'] };
const now = Math.floor(Date.now() / 1000);

// The panel says which stop it is before the server answers, then shows
// the first lines at once and the rest after (ArrivalsPanel, StopLines).
test('a busy stop shows its name before its times, then every line', async ({ page }) => {
  await page.addInitScript((v) => {
    localStorage.setItem('opentb-whats-new-seen', v);
    localStorage.setItem('opentb-settings', JSON.stringify({ state: { deviceName: 'Test', deviceNameConfirmed: true }, version: 2 }));
  }, SEEN_ID);
  await page.route('**/api/v1/stops', (r) => r.fulfill({ json: [STOP] }));
  let answer = () => {};
  const asked = new Promise<void>((r) => { answer = r; });
  await page.route('**/api/v1/stops/12476/arrivals**', async (r) => {
    await asked;
    await r.fulfill({ json: {
      stop: STOP, source: 'both', now_unix: now, from_unix: now, to_unix: now + 3600, primary_down: null,
      lines: Array.from({ length: 14 }, (_, i) => ({
        id: String(900 + i), name: String(601 + i), class: 'bus', color: '#1D71B8', direction: 0, direction_name: 'Dristorului',
        has_disability: true, operator: 'stbsa', group: null,
        capabilities: { live_vehicles: true, live_eta: true, passenger_count: true, ac_tracking: true },
        vehicles_upcoming: [{ arriving_time: 300, arriving_unix: now + 300, is_live: false }],
      })),
    } });
  });
  await page.goto('/?stop=12476');
  await expect(page.getByRole('heading', { name: STOP.stop_name })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('a[href^="/lines/9"]')).toHaveCount(0);
  answer();
  await expect(page.locator('a[href^="/lines/9"]')).toHaveCount(14);
  await page.locator('a[href^="/lines/913"]').scrollIntoViewIfNeeded();
  await expect(page.locator('a[href^="/lines/913"]')).toBeInViewport();
  // The room it keeps for shadows doesn't push the lines apart.
  const gap = await page.evaluate(() => {
    const [a, b] = document.querySelectorAll('section section');
    return b.querySelector('a')!.getBoundingClientRect().top - a.querySelector('ul')!.getBoundingClientRect().bottom;
  });
  expect(gap).toBeLessThan(18);
});

// A double tap zooms in (mapTap.test.ts) and opens nothing.
test('a double tap on a vehicle does not open it', async ({ page }) => {
  await page.addInitScript((v) => {
    localStorage.setItem('opentb-whats-new-seen', v);
    localStorage.setItem('opentb-settings', JSON.stringify({ state: { deviceName: 'Test', deviceNameConfirmed: true }, version: 2 }));
  }, SEEN_ID);
  await page.route('**/api/v1/stops', (r) => r.fulfill({ json: [STOP] }));
  await page.route('**/api/v1/stops/12476/arrivals**', (r) => r.fulfill({ json: {
    stop: STOP, source: 'both', now_unix: now, from_unix: now, to_unix: now + 3600, primary_down: null,
    lines: [{
      id: '942', name: '627', class: 'bus', color: '#1D71B8', direction: 0, direction_name: 'Dristorului',
      has_disability: true, operator: 'stbsa', group: null,
      capabilities: { live_vehicles: true, live_eta: true, passenger_count: true, ac_tracking: true },
      vehicles_upcoming: [{ arriving_time: 300, arriving_unix: now + 300, is_live: true, fleet: '6241', model: 'M-Benz Citaro EURO 4',
        passenger_sensor: 'equipped', on_board: null, ac: 'equipped', plate: 'B-04-LJX', step_free: true, distance_m: 900, lat: 44.4095, lon: 26.1935 }],
    }],
  } }));
  await page.goto('/?stop=12476');
  const bus = page.locator('.opentb-bus-wrapper');
  await expect(bus).toHaveCount(1, { timeout: 15000 });
  const card = page.getByRole('heading', { name: 'M-Benz Citaro EURO 4' });
  const tap = (times: number) => bus.evaluate((el, n) => {
    for (let i = 0; i < n; i += 1) el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }, times);
  await tap(2);
  await page.waitForTimeout(700);
  await expect(card).toHaveCount(0);
  await tap(1);
  await expect(card).toBeVisible();
});

// The trace over a line's route is a canvas, which Leaflet stretches while
// it zooms: it goes away for the zoom and is back after it (LineDetailPage).
test('the route trace steps aside for a zoom and comes back', async ({ page }) => {
  await page.addInitScript((v) => {
    localStorage.setItem('opentb-whats-new-seen', v);
    localStorage.setItem('opentb-settings', JSON.stringify({ state: { deviceName: 'Test', deviceNameConfirmed: true, snow: false }, version: 2 }));
  }, SEEN_ID);
  const path = [[44.4070, 26.1860], [44.4070, 26.1960], [44.4020, 26.1960]];
  const route = {
    route_id: '942', route_short_name: '627', route_long_name: '', route_color: '1D71B8', route_type: '3', class: 'bus', operator: 'stbsa', alert_aliases: [],
    capabilities: { live_vehicles: true, live_eta: true, passenger_count: true, ac_tracking: true }, deviation_status: 'likely_normal', group: null,
  };
  await page.route('**/api/v1/routes/942', (r) => r.fulfill({ json: route }));
  await page.route('**/api/v1/routes/942/stops**', (r) => r.fulfill({ json: { source: 'info_stb', tour: [], retour: [] } }));
  await page.route('**/api/v1/routes/942/shape**', (r) => r.fulfill({ json: { tour: path, retour: [...path].reverse(), source: 'info_stb' } }));
  await page.route('**/api/v1/routes/942/vehicles**', (r) => r.fulfill({ json: { route, source: 'info_stb', vehicles: [] } }));
  await page.goto('/lines/942');
  const ink = () => page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('.leaflet-overlay-pane canvas');
    if (!c || !c.width) return 0;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 100) n++;
    return n;
  });
  await expect.poll(ink, { timeout: 15_000 }).toBeGreaterThan(200);
  await page.waitForTimeout(1200); // past the flight to the route
  await expect.poll(ink).toBeGreaterThan(200);
  // On screen in its own green, so above the grey route, not under it.
  const green = async () => {
    const png = (await page.locator('.leaflet-container').screenshot()).toString('base64');
    return page.evaluate(async (b64) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')!;
      c.drawImage(img, 0, 0);
      // The middle of the map, away from the logo.
      const d = c.getImageData(img.width * 0.2, img.height * 0.2, img.width * 0.6, img.height * 0.6).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 51) < 12 && Math.abs(d[i + 1] - 170) < 12 && Math.abs(d[i + 2] - 68) < 12) n++;
      return n;
    }, png);
  };
  await expect.poll(green, { timeout: 9000 }).toBeGreaterThan(100);
  // Every state of the canvas from the wheel to well after the zoom.
  const seen = page.evaluate(async () => {
    const c = document.querySelector<HTMLCanvasElement>('.leaflet-overlay-pane canvas')!;
    const pane = document.querySelector('.leaflet-map-pane')!;
    const during: boolean[] = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 1500) {
      await new Promise(requestAnimationFrame);
      if (!pane.classList.contains('leaflet-zoom-anim')) continue;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      during.push(d.some((v, i) => i % 4 === 3 && v > 100));
    }
    return during;
  });
  const map = (await page.locator('.leaflet-container').boundingBox())!;
  await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2);
  await page.mouse.wheel(0, 240); // out, so the route stays in view
  const during = await seen;
  expect(during.length).toBeGreaterThan(2);
  // The frame the zoom begins in may still hold it.
  expect(during.slice(2)).not.toContain(true);
  await expect.poll(ink, { timeout: 9000 }).toBeGreaterThan(100);
});

for (const from of ['/', '/lines/942']) {
  test(`the OpenTB logo on ${from} opens the guide`, async ({ page }) => {
    await page.addInitScript((v) => {
      localStorage.setItem('opentb-whats-new-seen', v);
      localStorage.setItem('opentb-settings', JSON.stringify({ state: { deviceName: 'Test', deviceNameConfirmed: true }, version: 2 }));
    }, SEEN_ID);
    await page.goto(from);
    await page.getByRole('link', { name: /^OpenTB/ }).click();
    await expect(page).toHaveURL(/\/guide$/);
    await expect(page.getByRole('heading', { name: 'Beyond InfoTB' })).toBeVisible();
  });
}
