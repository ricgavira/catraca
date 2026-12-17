import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buy, newEvent, setup, teardown, ticketCount, type Ctx } from './support.js';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(() => teardown(ctx));

describe('rajada de compras pela API', () => {
  it('30 compras simultâneas com lotação 5 dão 5 x 202 e 25 x 409, em 6 eventos novos', async () => {
    for (let round = 0; round < 6; round++) {
      const id = await newEvent(ctx, { capacity: 5 });
      const res = await Promise.all(
        Array.from({ length: 30 }, (_, i) =>
          buy(ctx, id, { buyerEmail: `carga${i}@example.com`, cardNumber: '4000000000000001' }),
        ),
      );
      expect(res.filter((r) => r.statusCode === 202), `rodada ${round}`).toHaveLength(5);
      expect(res.filter((r) => r.statusCode === 409)).toHaveLength(25);
      expect(res.filter((r) => r.statusCode === 409).every((r) => r.json().error === 'sold_out')).toBe(
        true,
      );
      expect(await ticketCount(ctx, id)).toBe(5);
    }
  });
});
