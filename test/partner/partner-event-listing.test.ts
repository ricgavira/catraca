import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buy, cancelEvent, GOOD, getWithKey, newEvent, setup, teardown, type Ctx } from './support.js';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await setup();
});
beforeEach(async () => {
  await ctx.pool.query('DELETE FROM tickets; DELETE FROM events');
});
afterAll(() => teardown(ctx));

const list = async () => {
  const res = await getWithKey(ctx, '/api/partner/events');
  expect(res.statusCode).toBe(200);
  return res.json() as Array<Record<string, unknown>>;
};

describe('GET /api/partner/events', () => {
  it('lista vazia quando não há eventos à venda', async () => {
    expect(await list()).toEqual([]);
  });

  it('traz exatamente id, name, startsAt com -03:00, priceCents e availableSeats', async () => {
    const id = await newEvent(ctx, { capacity: 2, name: 'Jazz no Porão', priceCents: 10000 });
    expect(await list()).toEqual([
      {
        id,
        name: 'Jazz no Porão',
        startsAt: '2030-01-15T20:00:00-03:00',
        priceCents: 10000,
        availableSeats: 2,
      },
    ]);
  });

  it('só traz publicados e não cancelados', async () => {
    const onSale = await newEvent(ctx);
    await newEvent(ctx, { publish: false });
    const cancelled = await newEvent(ctx);
    await cancelEvent(ctx, cancelled);
    expect((await list()).map((e) => e.id)).toEqual([onSale]);
  });

  it('availableSeats desconta pendentes e esgotado continua listado com 0', async () => {
    const id = await newEvent(ctx, { capacity: 2 });
    expect((await buy(ctx, id, GOOD)).statusCode).toBe(202);
    expect((await list())[0]!.availableSeats).toBe(1);
    expect((await buy(ctx, id, GOOD)).statusCode).toBe(202);
    expect(await list()).toMatchObject([{ id, availableSeats: 0 }]);
  });

  it('compra recusada libera a vaga na listagem', async () => {
    const id = await newEvent(ctx, { capacity: 1 });
    await buy(ctx, id, GOOD);
    await ctx.pool.query("UPDATE tickets SET status = 'declined'");
    expect((await list())[0]!.availableSeats).toBe(1);
  });
});
