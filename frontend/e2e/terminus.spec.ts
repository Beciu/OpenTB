import { test, expect } from '@playwright/test';
import { SEEN_ID } from './seenId';


// A bus standing at the start of its line, waiting out its layover, stays
// on the stop's map (backend markWaitingAtTerminus, lib/approaching).
// 627 at M Nicolae Teclu, 2026-12-20, with fake data.
const STOP = { stop_id: '12476', stop_name: 'M Nicolae Teclu', stop_lat: 44.406885, stop_lon: 26.19658, classes: ['bus'] };
const now = Math.floor(Date.now() / 1000);

test('a bus waiting at the terminus shows on the stop’s map', async ({ page }, info) => {
  await page.addInitScript((v) => localStorage.setItem('opentb-whats-new-seen', v), SEEN_ID);
  await page.route('**/api/v1/stops', (r) => r.fulfill({ json: [STOP] }));
  await page.route('**/api/v1/stops/12476/arrivals**', (r) => r.fulfill({ json: {
    stop: STOP, source: 'both', now_unix: now, from_unix: now, to_unix: now + 3600, primary_down: null,
    lines: [{
      id: '942', name: '627', class: 'bus', color: '#1D71B8', direction: 0, direction_name: 'Dristorului',
      has_disability: true, operator: 'stbsa', group: null,
      capabilities: { live_vehicles: true, live_eta: true, passenger_count: true, ac_tracking: true },
      vehicles_upcoming: [
        { arriving_time: null, arriving_unix: null, is_live: true, waiting: true, fleet: '6241', model: 'M-Benz Citaro EURO 4', departing_time: 600, departing_unix: now + 600,
          passenger_sensor: 'equipped', on_board: null, ac: 'equipped', plate: 'B-04-LJX', step_free: true, distance_m: 0, lat: 44.40694, lon: 26.19625 },
        { arriving_time: null, arriving_unix: null, is_live: true, waiting: true, fleet: '4854', model: 'M-Benz Citaro EURO 4',
          passenger_sensor: 'equipped', on_board: null, ac: 'equipped', plate: 'B-90-FTU', step_free: true, distance_m: 0, lat: 44.40691, lon: 26.19655 },
        { arriving_time: 600, arriving_unix: now + 600, is_live: false, waiting_fleet: '6241' },
        { arriving_time: 1800, arriving_unix: now + 1800, is_live: false },
      ],
    }],
  } }));
  await page.goto('/?stop=12476');
  const name = page.getByPlaceholder(/phone/i);
  await name.waitFor({ timeout: 5000 }).catch(() => {});
  if (await name.isVisible().catch(() => false)) { await name.fill('Test'); await page.getByRole('button', { name: 'Save' }).click(); }

  await expect(page.getByText('#6241')).toBeVisible({ timeout: 15000 });
  const marker = page.locator('.opentb-bus-wrapper');
  await expect(marker).toHaveCount(2);
  // Each has its card, with its departure when known, and no trip is there twice.
  const cards = page.getByRole('listitem').or(page.locator('li[role=button]')).filter({ hasText: /Waiting at the terminus/ });
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('#6241');
  await expect(cards.first()).toContainText('9 min');
  await expect(cards.last()).toContainText('#4854');
  await expect(page.getByText('9 min', { exact: true })).toHaveCount(1);
  await expect(page.getByText('A bus is waiting at the terminus')).toHaveCount(0);
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}/terminus-map.png` });
  // On a phone the bottom sheet may cover the marker; the click goes to it directly.
  await marker.first().dispatchEvent('click');
  await expect(page.getByRole('heading', { name: 'M-Benz Citaro EURO 4' })).toBeVisible();
  await expect(page.getByText(/Waiting at the terminus · Scheduled \d\d:\d\d/)).toBeVisible();
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}/terminus-card.png` });
});
