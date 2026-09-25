// Ticket offices and ticket machines with address and weekly opening
// hours. Served from memory; see services/ticketOffices.ts.

import { Hono } from 'hono';
import { getTicketOffices } from '../services/ticketOffices.js';
import { log } from '../log.js';

export const ticketOfficesRouter = new Hono();

ticketOfficesRouter.get('/ticket-offices', async (c) => {
  try {
    return c.json({ ticket_offices: await getTicketOffices() });
  } catch (err) {
    log.warn('ticket offices unavailable', { err: String(err) });
    return c.json({ error: 'TICKET_OFFICES_UNAVAILABLE' }, 503);
  }
});
