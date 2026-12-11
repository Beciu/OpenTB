import { test, expect, type Page } from '@playwright/test';

// The AC/heating report list (components/AcReportList) is a full-window
// overlay. It must cover the whole window — title row at the top, tab bar
// hidden — even when the AC page under it was scrolled first. Fake data.
const report = (v: string, model: string, device: string, at: string) =>
  ({ reported_at: at, vehicle: v, status: 'working', device, class: 'bus', model, id: v, device_id: 'd' + v, block: null });

async function openList(page: Page) {
  await page.route('**/api/v1/ac-reports/counts**', (r) => r.fulfill({ json: { device: 2, server: 4, sharing: true, other_servers: 3, other_reports: 120 } }));
  await page.route('**/api/v1/ac-reports/list**', (r) => r.fulfill({ json: { total: 4, reports: [
    report('7032', 'M-Benz Citaro Hibrid', 'Andreea1-Chrome', '2026-12-10T14:40:00Z'),
    report('7294', 'ZTE Granton 12m', 'Beciu S24 Ultra Firefox', '2026-12-03T07:52:00Z'),
    report('6648', 'Otokar Kent 12m', 'Telefonămiu', '2026-11-27T10:48:00Z'),
    report('7051', 'M-Benz Citaro Hibrid', 'Beciu S24 Ultra Firefox', '2026-11-23T13:45:00Z'),
  ] } }));
  await page.route('**/api/v1/admin/me**', (r) => r.fulfill({ json: { admin: true } }));
  await page.goto('/ac-report');
  const name = page.getByPlaceholder(/phone/i);
  await name.waitFor({ timeout: 5000 }).catch(() => {});
  if (await name.isVisible().catch(() => false)) { await name.fill('Test'); await page.getByRole('button', { name: 'Save' }).click(); }
  const counter = page.getByText('All reports on this server');
  await counter.scrollIntoViewIfNeeded();
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(300);
  await counter.click();
  await page.getByText('Vehicle 7032').waitFor();
}

async function dialogBox(page: Page) {
  return page.evaluate(() => {
    const d = document.querySelector('[role=dialog]')!.getBoundingClientRect();
    return { top: d.top, bottom: d.bottom, vh: innerHeight, docScroll: document.scrollingElement!.scrollTop, bodyScroll: document.body.scrollTop, rootScroll: document.getElementById('root')!.scrollTop, mainScroll: document.querySelector('main')!.scrollTop };
  });
}

test('report list covers the window after scrolling', async ({ page }, info) => {
  await page.setViewportSize({ width: 998, height: 640 });
  await openList(page);
  const steps: Record<string, unknown> = { opened: await dialogBox(page) };
  await page.mouse.move(500, 300);
  await page.mouse.wheel(0, 800);
  await page.waitForTimeout(300);
  steps.wheel = await dialogBox(page);
  await page.getByText('Admin actions').first().click();
  await page.waitForTimeout(300);
  steps.admin = await dialogBox(page);
  console.log(info.project.name, JSON.stringify(steps));
  await page.screenshot({ path: `e2e/screenshots/${info.project.name}/report-list.png` });
  for (const s of Object.values(steps) as { top: number; bottom: number; vh: number }[]) {
    expect(s.top).toBe(0);
    expect(s.bottom).toBe(s.vh);
  }
  await page.locator('[role=dialog] header').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('[role=dialog]')).toHaveCount(0);
  await expect(page.locator('nav[aria-label]')).toBeInViewport();
});
