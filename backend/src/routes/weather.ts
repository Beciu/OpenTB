// Hourly weather for Bucharest, from Open-Meteo via a shared cache.
// See services/weather.ts.

import { Hono } from 'hono';
import { getWeather } from '../services/weather.js';

export const weatherRouter = new Hono();

weatherRouter.get('/weather', async (c) => {
  // 1–24, default 3; a number out of range is clamped (0 gives 1).
  const asked = Number.parseInt(c.req.query('hours') ?? '', 10);
  const hours = Number.isNaN(asked) ? 3 : Math.min(Math.max(asked, 1), 24);
  const weather = await getWeather(hours);
  if (!weather) return c.json({ error: 'WEATHER_UNAVAILABLE' }, 503);
  return c.json({ location: 'Bucharest', source: 'open-meteo', ...weather });
});
