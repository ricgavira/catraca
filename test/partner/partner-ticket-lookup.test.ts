import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buy, GOOD, getWithKey, newEvent, setup, teardown, type Ctx } from './support.js';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await setup();
});
beforeEach(async () => {
  await ctx.pool.query('DELETE FROM tickets; DELETE FROM events');
});
afterAll(() => teardown(ctx));

describe('GET /api/partner/tickets/:ticketId', () => {
  it('ingresso comprado pela API: ticketId, code, eventId, status e checkedIn', async () => {
    const eventId = await newEvent(ctx);
    const bought = (await buy(ctx, eventId, GOOD)).json();
    const res = await getWithKey(ctx, `/api/partner/tickets/${bought.ticketId}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ticketId: bought.ticketId,
      code: bought.code,
      eventId,
      status: 'pending',
      checkedIn: false,
    });
  });

  it('acompanha o status do banco e checkedIn vira true com checked_in_at', async () => {
    const eventId = await newEvent(ctx);
    const { ticketId } = (await buy(ctx, eventId, GOOD)).json();
    await ctx.pool.query("UPDATE tickets SET status = 'confirmed', checked_in_at = now()");
    expect((await getWithKey(ctx, `/api/partner/tickets/${ticketId}`)).json()).toMatchObject({
      status: 'confirmed',
      checkedIn: true,
    });
    await ctx.pool.query("UPDATE tickets SET status = 'refunded'");
    expect((await getWithKey(ctx, `/api/partner/tickets/${ticketId}`)).json().status).toBe('refunded');
  });

  it('enxerga ingresso da vitrine (com comprador logado)', async () => {
    const eventId = await newEvent(ctx);
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/entrar',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'email=participante%40catraca.test&password=catraca123',
    });
    const session = login.cookies.find((c) => c.name === 'session')!.value;
    const web = await ctx.app.inject({
      method: 'POST',
      url: `/eventos/${eventId}/comprar`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cookies: { session },
      payload: 'card=4000000000000001',
    });
    expect(web.statusCode).toBe(302);
    const row = (
      await ctx.pool.query('SELECT id, code FROM tickets WHERE buyer_user_id IS NOT NULL')
    ).rows[0];
    const res = await getWithKey(ctx, `/api/partner/tickets/${row.id}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ticketId: row.id, code: row.code, eventId });
  });

  it('inexistente ou malformado dá 404 ticket_not_found', async () => {
    for (const id of ['tkt_inexistente', 'a%20b%27', '%E0%A4%A', 'x'.repeat(500)]) {
      const res = await getWithKey(ctx, `/api/partner/tickets/${id}`);
      expect(res.statusCode, id).toBe(404);
      expect(res.json()).toEqual({ error: 'ticket_not_found' });
    }
  });
});
