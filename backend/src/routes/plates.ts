// POST /api/v1/vehicles/:fleet/plate {plate}: a rider's reading of the
// registration plate of a vehicle OpenTB has none for, or a change to the
// one this device sent in the last 10 minutes (services/plateReports). The
// device comes from the X-OpenTB-Device header.

import { Hono } from 'hono';
import { canonicalDevice, requestDevice } from '../services/devices.js';
import { vehicleCatalog } from '../services/vehicles.js';
import { cleanPlate, MAX_PLATES_PER_DAY, placeOf, submitPlate } from '../services/plateReports.js';
import { platesReady } from '../services/fleetRegistry.js';
import { addToday, clientKey, countToday, limitKey } from '../middleware/rateLimit.js';

// Plates one address may send a day, whatever device ids it uses.
const MAX_ADDRESS_PLATES_PER_DAY = 40;

export const platesRouter = new Hono();

// GET /api/v1/vehicles/catalog: every vehicle seen under a fleet number,
// with its model, type, line and plate (services/vehicles vehicleCatalog).
platesRouter.get('/vehicles/catalog', async (c) => {
  c.header('Cache-Control', 'public, max-age=60');
  return c.json({ vehicles: await vehicleCatalog() });
});

platesRouter.post('/vehicles/:fleet/plate', async (c) => {
  const fleet = c.req.param('fleet');
  const body = (await c.req.json().catch(() => null)) as { plate?: unknown } | null;
  if (!/^\d{1,5}$/.test(fleet)) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  const plate = cleanPlate(body?.plate);
  if (!plate) return c.json({ error: 'BAD_PLATE' }, 400);
  const sent = requestDevice();
  if (!sent) return c.json({ error: 'DEVICE_REQUIRED' }, 400);
  if (!platesReady()) return c.json({ error: 'TRY_LATER' }, 503);
  const address = `plate:${limitKey(c) ?? '?'}`;
  if (countToday(address) >= MAX_ADDRESS_PLATES_PER_DAY) return c.json({ error: 'DAILY_LIMIT', limit: MAX_PLATES_PER_DAY }, 429);
  const r = submitPlate(fleet, plate, canonicalDevice(sent), placeOf(clientKey(c) ?? '?'));
  if (r.ok && !r.changed) addToday(address);
  if (r.ok) return c.json({ fleet, plate: r.plate, editable_until: r.editable_until }, r.changed ? 200 : 201);
  if (r.error === 'DAILY_LIMIT') return c.json({ error: r.error, limit: MAX_PLATES_PER_DAY }, 429);
  return c.json({ error: r.error, ...(r.plate ? { plate: r.plate } : {}) }, 409);
});
