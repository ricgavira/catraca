import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Ctx, setup, teardown } from './support.js';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(() => teardown(ctx));

const UNAUTHORIZED = { error: 'unauthorized' };
const routes = [
  { method: 'GET', url: '/api/partner/events' },
  { method: 'POST', url: '/api/partner/events/evt_x/purchases' },
  { method: 'GET', url: '/api/partner/tickets/tkt_x' },
] as const;

describe('chave de parceiro', () => {
  for (const r of routes) {
    it(`${r.method} ${r.url} sem chave dá 401 unauthorized`, async () => {
      const res = await ctx.app.inject({ method: r.method, url: r.url });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(UNAUTHORIZED);
    });

    it(`${r.method} ${r.url} com chave errada dá 401 unauthorized`, async () => {
      const res = await ctx.app.inject({
        method: r.method,
        url: r.url,
        headers: { 'x-api-key': 'errada' },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(UNAUTHORIZED);
    });
  }

  it('chave com prefixo ou sufixo da certa também é recusada', async () => {
    for (const key of ['test-ke', 'test-key ', 'test-keyx', '']) {
      const res = await ctx.app.inject({
        method: 'GET',
        url: '/api/partner/events',
        headers: { 'x-api-key': key },
      });
      expect(res.statusCode).toBe(401);
    }
  });

  it('401 vence corpo não JSON, malformado, sem content-type e de outro tipo', async () => {
    const cases: Array<[string, Record<string, string>]> = [
      ['{nao e json', { 'content-type': 'application/json' }],
      ['lixo', { 'content-type': 'text/plain' }],
      ['a=b', { 'content-type': 'application/x-www-form-urlencoded' }],
      ['{"x":1}', {}],
      ['', { 'content-type': 'application/json' }],
      ['x', { 'content-type': 'application/xml' }],
    ];
    for (const [payload, headers] of cases) {
      for (const key of [undefined, 'errada']) {
        const res = await ctx.app.inject({
          method: 'POST',
          url: '/api/partner/events/evt_x/purchases',
          headers: key ? { ...headers, 'x-api-key': key } : headers,
          payload,
        });
        expect(res.statusCode, `${payload} / ${key}`).toBe(401);
        expect(res.json()).toEqual(UNAUTHORIZED);
      }
    }
  });
});
