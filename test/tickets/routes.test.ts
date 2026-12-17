import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../src/db/seed.js';
import { createEvent, publishEvent } from '../../src/events/service.js';
import { testApp, testPool } from '../helpers.js';

let pool: Pool;
let app: FastifyInstance;
let organizer: string;
let orgSession: string;
let buyer: string;
let other: string;
const NOW = new Date('2026-12-16T12:00:00-03:00');

beforeAll(async () => {
  pool = await testPool();
  await seed(pool);
  app = testApp(pool, { now: () => NOW });
  organizer = (await pool.query("SELECT id FROM users WHERE email = 'org-a@catraca.test'")).rows[0].id;
  orgSession = await signIn('org-a@catraca.test', 'catraca123');
  buyer = await signIn('participante@catraca.test', 'catraca123');
  const res = await post('/cadastro', { name: 'Outra Pessoa', email: 'outra@catraca.test', password: 'senha-forte' });
  other = res.cookies.find((c) => c.name === 'session')!.value;
});
beforeEach(async () => {
  await pool.query('DELETE FROM tickets; DELETE FROM events');
});
afterAll(async () => {
  await app?.close();
  await pool?.end();
});

function post(url: string, fields: Record<string, string> = {}, session?: string) {
  return app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    cookies: session ? { session } : {},
    payload: new URLSearchParams(fields).toString(),
  });
}
const get = (url: string, session?: string) =>
  app.inject({ method: 'GET', url, cookies: session ? { session } : {} });

async function signIn(email: string, password: string): Promise<string> {
  const res = await post('/entrar', { email, password });
  return res.cookies.find((c) => c.name === 'session')!.value;
}

async function publishedEvent(capacity: number, name = 'Show do Bar'): Promise<string> {
  const event = await createEvent(pool, organizer, {
    name,
    startsAt: new Date('2030-01-15T20:00:00-03:00'),
    venue: 'Bar do Zé',
    capacity,
    priceCents: 10000,
  });
  await publishEvent(pool, organizer, event.id, NOW);
  return event.id;
}
const ticketCount = async () => Number((await pool.query('SELECT count(*) FROM tickets')).rows[0].count);
const buy = (eventId: string, card: string, session = buyer) =>
  post(`/eventos/${eventId}/comprar`, { card }, session);

describe('compra pela vitrine', () => {
  it('visitante é redirecionado para /entrar e organizador recebe 403, sem ingresso', async () => {
    const id = await publishedEvent(5);

    const visitor = await post(`/eventos/${id}/comprar`, { card: '4000000000000001' });
    const org = await buy(id, '4000000000000001', orgSession);

    expect(visitor.statusCode).toBe(302);
    expect(visitor.headers.location).toBe('/entrar');
    expect(org.statusCode).toBe(403);
    expect(await ticketCount()).toBe(0);
  });

  it('participante compra, vai para Meus ingressos e o ingresso nasce pendente', async () => {
    const id = await publishedEvent(5);

    const res = await buy(id, '4000000000000001');

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/meus-ingressos');
    const { rows } = await pool.query(
      `SELECT t.status, t.buyer_email, u.email FROM tickets t JOIN users u ON u.id = t.buyer_user_id`,
    );
    expect(rows).toEqual([{ status: 'pending', buyer_email: 'participante@catraca.test', email: 'participante@catraca.test' }]);
  });

  it('número com espaços entre os grupos é aceito', async () => {
    const id = await publishedEvent(5);

    expect((await buy(id, '4000 0000 0000 0001')).statusCode).toBe(302);
    expect(await ticketCount()).toBe(1);
  });

  it('cartão inválido responde 422 com mensagem e não cria ingresso', async () => {
    const id = await publishedEvent(5);

    for (const card of ['400000000000000', '40000000000000011', 'abcdabcdabcdabcd', '']) {
      const res = await buy(id, card);
      expect(res.statusCode).toBe(422);
      expect(res.body).toContain('Cartão inválido');
    }
    expect(await ticketCount()).toBe(0);
  });

  it('rascunho e evento inexistente respondem 404', async () => {
    const draft = await createEvent(pool, organizer, {
      name: 'Rascunho',
      startsAt: new Date('2030-01-15T20:00:00-03:00'),
      venue: 'Bar',
      capacity: 5,
      priceCents: 10000,
    });

    expect((await buy(draft.id, '4000000000000001')).statusCode).toBe(404);
    expect((await buy('evt_nao_existe', '4000000000000001')).statusCode).toBe(404);
    expect(await ticketCount()).toBe(0);
  });

  it('sem vaga a vitrine mostra "Ingressos esgotados" e a tentativa também', async () => {
    const id = await publishedEvent(1);
    expect((await get('/', buyer)).body).toContain(`action="/eventos/${id}/comprar"`);
    expect((await buy(id, '4000000000000001')).statusCode).toBe(302);

    const page = (await get('/', buyer)).body;
    expect(page).toContain('Ingressos esgotados');
    expect(page).not.toContain(`action="/eventos/${id}/comprar"`);
    const again = await buy(id, '4000000000000001');
    expect(again.statusCode).toBe(409);
    expect(again.body).toContain('Ingressos esgotados');
    expect(await ticketCount()).toBe(1);
  });

  it('a vitrine mostra o formulário para visitante e participante, e não para o organizador', async () => {
    const id = await publishedEvent(5);
    const form = `action="/eventos/${id}/comprar"`;

    expect((await get('/')).body).toContain(form);
    expect((await get('/', buyer)).body).toContain(form);
    expect((await get('/', orgSession)).body).not.toContain(form);
  });

  it('30 compras simultâneas pelo HTTP com lotação 5 dão 5 redirecionamentos e 25 esgotados, em 10 eventos', async () => {
    for (let round = 0; round < 10; round++) {
      const id = await publishedEvent(5, `Rodada ${round}`);

      const res = await Promise.all(Array.from({ length: 30 }, () => buy(id, '4000000000000001')));

      expect(res.filter((r) => r.statusCode === 302)).toHaveLength(5);
      expect(res.filter((r) => r.statusCode === 409 && r.body.includes('Ingressos esgotados'))).toHaveLength(25);
      expect(Number((await pool.query('SELECT count(*) FROM tickets WHERE event_id = $1', [id])).rows[0].count)).toBe(5);
    }
  });
});

describe('/meus-ingressos', () => {
  it('visitante vai para /entrar e organizador recebe 403', async () => {
    const visitor = await get('/meus-ingressos');
    expect(visitor.statusCode).toBe(302);
    expect(visitor.headers.location).toBe('/entrar');
    expect((await get('/meus-ingressos', orgSession)).statusCode).toBe(403);
  });

  it('lista evento, status e código só dos próprios ingressos', async () => {
    const id = await publishedEvent(5, 'Show <do> Bar');
    await buy(id, '4000000000000001');
    await buy(id, '4000000000000001', other);
    const rows = (await pool.query('SELECT code, buyer_email FROM tickets')).rows;
    const mine = rows.find((r) => r.buyer_email === 'participante@catraca.test').code;
    const theirs = rows.find((r) => r.buyer_email === 'outra@catraca.test').code;

    const page = (await get('/meus-ingressos', buyer)).body;

    expect(page).toContain('Show &lt;do&gt; Bar');
    expect(page).toContain('pendente');
    expect(page).toContain(mine);
    expect(page).not.toContain(theirs);
  });

  it('mostra o rótulo de cada status', async () => {
    const id = await publishedEvent(10);
    for (let i = 0; i < 5; i++) await buy(id, '4000000000000001');
    const ids = (await pool.query('SELECT id FROM tickets ORDER BY id')).rows.map((r) => r.id);
    const statuses = ['pending', 'confirmed', 'declined', 'cancelled', 'refunded'];
    for (const [i, s] of statuses.entries()) {
      await pool.query('UPDATE tickets SET status = $2 WHERE id = $1', [ids[i], s]);
    }

    const page = (await get('/meus-ingressos', buyer)).body;

    for (const label of ['pendente', 'confirmado', 'recusado', 'cancelado', 'estornado']) {
      expect(page).toContain(`>${label}<`);
    }
  });

  it('sem ingressos mostra aviso', async () => {
    expect((await get('/meus-ingressos', buyer)).body).toContain('ainda não comprou');
  });
});
