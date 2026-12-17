import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { testApp } from '../helpers.js';
import { KEY } from './support.js';

describe('erro inesperado na API de parceiros', () => {
  it('devolve 500 com corpo exato internal_error, sem vazar a mensagem', async () => {
    const pool = {
      query: async () => {
        throw new Error('segredo: falha de banco');
      },
    } as unknown as Pool;
    const app = testApp(pool, { partnerKey: KEY });
    const res = await app.inject({
      method: 'GET',
      url: '/api/partner/events',
      headers: { 'x-api-key': KEY },
    });
    expect(res.statusCode).toBe(500);
    expect(res.body).toBe('{"error":"internal_error"}');
    const noKey = await app.inject({ method: 'GET', url: '/api/partner/events' });
    expect(noKey.statusCode).toBe(401);
    await app.close();
  });
});
