import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../src/db/seed.js';
import type { ManageContext } from '../../src/events/sections.js';
import { testApp, testPool } from '../helpers.js';

let pool: Pool;
let app: FastifyInstance;
let orgA: string;
let orgB: string;
let participant: string;
let calls: ManageContext[];
const eventId = 'evt_sec';
const NOW = new Date('2026-12-16T12:00:00-03:00');

async function signIn(email: string): Promise<string> {
  const login = testApp(pool, { now: () => NOW });
  const res = await login.inject({
    method: 'POST',
    url: '/entrar',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ email, password: 'catraca123' }).toString(),
  });
  await login.close();
  return res.cookies.find((c) => c.name === 'session')!.value;
}
const page = (session?: string, id = eventId) =>
  app.inject({ url: `/organizador/eventos/${id}`, cookies: session ? { session } : {} });

beforeAll(async () => {
  pool = await testPool();
  await seed(pool);
  orgA = await signIn('org-a@catraca.test');
  orgB = await signIn('org-b@catraca.test');
  participant = await signIn('participante@catraca.test');
  const owner = await pool.query<{ id: string }>("SELECT id FROM users WHERE email = 'org-a@catraca.test'");
  await pool.query(
    `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents)
     VALUES ($1, $2, 'Evento das Seções', '2030-01-15T20:00:00-03:00', 'Bar', 5, 10000)`,
    [eventId, owner.rows[0]!.id],
  );
});

// App novo a cada teste: o que um teste registra não vaza para os outros.
beforeEach(() => {
  calls = [];
  app = testApp(pool, { now: () => NOW });
  // O que F05, F06 e F07 fazem no próprio plugin.
  app.manageSections.register({
    id: 'fake-b',
    order: 20,
    render: async (ctx) => {
      calls.push(ctx);
      return '<p>segunda seção</p>';
    },
  });
  app.manageSections.register({
    id: 'fake-a',
    order: 10,
    render: async (ctx) => `<p>primeira seção de ${ctx.event.name} para ${ctx.organizer.email}</p>`,
  });
});
afterEach(() => app.close());
afterAll(() => pool?.end());

describe('seções da página de gestão', () => {
  it('uma seção registrada aparece na página, em ordem, dentro de <section>', async () => {
    const res = await page(orgA);

    expect(res.statusCode).toBe(200);
    const a = res.body.indexOf('<section data-section="fake-a">');
    const b = res.body.indexOf('<section data-section="fake-b">');
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
    expect(res.body).toContain('primeira seção de Evento das Seções para org-a@catraca.test');
    expect(res.body).toContain('<p>segunda seção</p>');
  });

  it('a seção recebe o evento, o organizador e a requisição', async () => {
    await page(orgA);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.event.id).toBe(eventId);
    expect(calls[0]!.organizer.email).toBe('org-a@catraca.test');
    expect(calls[0]!.req.url).toBe(`/organizador/eventos/${eventId}`);
  });

  it('evento inexistente ou de outro organizador dá 404 antes de qualquer seção renderizar', async () => {
    const other = await page(orgB);
    const missing = await page(orgA, 'nao-existe');
    const visitor = await page();
    const part = await page(participant);

    expect([other.statusCode, missing.statusCode, visitor.statusCode, part.statusCode]).toEqual([404, 404, 302, 403]);
    expect(calls).toHaveLength(0);
    expect(other.body).not.toContain('seção');
    expect(other.body).not.toContain('Evento das Seções');
  });

  it('o HTML da seção é confiável: a página não o escapa de novo', async () => {
    app.manageSections.register({ id: 'html', order: 30, render: async () => '<b id="cru">negrito</b>' });

    expect((await page(orgA)).body).toContain('<b id="cru">negrito</b>');
  });

  it('seção que falha derruba a página com 500, sem mostrar HTML parcial', async () => {
    app.manageSections.register({
      id: 'quebrada',
      order: 40,
      render: async () => {
        throw new Error('falhou');
      },
    });

    const res = await page(orgA);

    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('segunda seção');
  });

  it('id repetido é recusado', () => {
    expect(() => app.manageSections.register({ id: 'fake-a', order: 1, render: async () => '' })).toThrow(/fake-a/);
  });
});
