import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../src/db/seed.js';
import { createEvent, listOnSale, publishEvent } from '../../src/events/service.js';
import { settleDueTickets } from '../../src/tickets/gateway.js';
import { testApp, testPool } from '../helpers.js';

let pool: Pool;
let app: FastifyInstance;
let organizer: string;
let orgA: string;
let orgB: string;
let buyer: string;
const NOW = new Date('2026-12-16T12:00:00-03:00');

beforeAll(async () => {
  pool = await testPool();
  await seed(pool);
  app = testApp(pool, { now: () => NOW });
  organizer = (await pool.query("SELECT id FROM users WHERE email = 'org-a@catraca.test'")).rows[0].id;
  orgA = await signIn('org-a@catraca.test');
  orgB = await signIn('org-b@catraca.test');
  buyer = await signIn('participante@catraca.test');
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

async function signIn(email: string): Promise<string> {
  const res = await post('/entrar', { email, password: 'catraca123' });
  return res.cookies.find((c) => c.name === 'session')!.value;
}

async function newEvent(opts: { publish?: boolean; name?: string; capacity?: number } = {}): Promise<string> {
  const event = await createEvent(pool, organizer, {
    name: opts.name ?? 'Show do Bar',
    startsAt: new Date('2030-01-15T20:00:00-03:00'),
    venue: 'Bar do Zé',
    capacity: opts.capacity ?? 5,
    priceCents: 10000,
  });
  if (opts.publish !== false) await publishEvent(pool, organizer, event.id, NOW);
  return event.id;
}

async function buy(eventId: string, card: string, session = buyer) {
  return post(`/eventos/${eventId}/comprar`, { card }, session);
}
const statuses = async (eventId: string): Promise<string[]> =>
  (await pool.query('SELECT status FROM tickets WHERE event_id = $1 ORDER BY created_at, id', [eventId])).rows.map(
    (r) => r.status,
  );
const cancel = (id: string, session?: string, fields: Record<string, string> = { confirm: 'sim' }) =>
  post(`/organizador/eventos/${id}/cancelar`, fields, session);

describe('seção de cancelamento na página de gestão', () => {
  it('evento publicado mostra o formulário com confirmação e o botão, não "Evento cancelado"', async () => {
    const id = await newEvent();

    const res = await get(`/organizador/eventos/${id}`, orgA);

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<section data-section="cancelamento">');
    expect(res.body).toContain(`action="/organizador/eventos/${id}/cancelar"`);
    expect(res.body).toContain('name="confirm"');
    expect(res.body).toContain('Cancelar evento');
    expect(res.body).not.toContain('Evento cancelado');
  });

  it('depois de cancelar mostra "Evento cancelado" e some o botão', async () => {
    const id = await newEvent();
    await cancel(id, orgA);

    const res = await get(`/organizador/eventos/${id}`, orgA);

    expect(res.body).toContain('Evento cancelado');
    expect(res.body).not.toContain('Cancelar evento');
    expect(res.body).not.toContain(`action="/organizador/eventos/${id}/cancelar"`);
  });

  it('rascunho explica que só publicado pode ser cancelado, sem botão', async () => {
    const id = await newEvent({ publish: false });

    const res = await get(`/organizador/eventos/${id}`, orgA);

    expect(res.body).toContain('Só evento publicado pode ser cancelado');
    expect(res.body).not.toContain('name="confirm"');
  });
});

describe('POST /organizador/eventos/:id/cancelar', () => {
  it('cancela, redireciona para a gestão e aplica os efeitos', async () => {
    const id = await newEvent();
    const res = await cancel(id, orgA);

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`/organizador/eventos/${id}`);
    const { rows } = await pool.query('SELECT cancelled_at FROM events WHERE id = $1', [id]);
    expect(rows[0].cancelled_at).not.toBeNull();
  });

  it('visitante vai para /entrar, participante recebe 403', async () => {
    const id = await newEvent();

    const visitor = await cancel(id);
    const participant = await cancel(id, buyer);

    expect([visitor.statusCode, participant.statusCode]).toEqual([302, 403]);
    expect(visitor.headers.location).toBe('/entrar');
    expect((await pool.query('SELECT cancelled_at FROM events WHERE id = $1', [id])).rows[0].cancelled_at).toBeNull();
  });

  it('evento de outro organizador ou inexistente dá 404 sem dados e não cancela', async () => {
    const id = await newEvent({ name: 'Segredo do Organizador A' });

    const foreign = await cancel(id, orgB);
    const missing = await cancel('evt_nao_existe', orgA);

    expect([foreign.statusCode, missing.statusCode]).toEqual([404, 404]);
    expect(foreign.body).not.toContain('Segredo do Organizador A');
    expect((await pool.query('SELECT cancelled_at FROM events WHERE id = $1', [id])).rows[0].cancelled_at).toBeNull();
  });

  it('rascunho dá 409 com mensagem clara e não cancela', async () => {
    const id = await newEvent({ publish: false });

    const res = await cancel(id, orgA);

    expect(res.statusCode).toBe(409);
    expect(res.body).toContain('Só evento publicado pode ser cancelado');
    expect((await pool.query('SELECT cancelled_at FROM events WHERE id = $1', [id])).rows[0].cancelled_at).toBeNull();
  });

  it('já cancelado dá 409 "Evento já cancelado" e não muda a data', async () => {
    const id = await newEvent();
    await cancel(id, orgA);
    const first = (await pool.query('SELECT cancelled_at FROM events WHERE id = $1', [id])).rows[0].cancelled_at;

    const again = await cancel(id, orgA);

    expect(again.statusCode).toBe(409);
    expect(again.body).toContain('Evento já cancelado');
    const second = (await pool.query('SELECT cancelled_at FROM events WHERE id = $1', [id])).rows[0].cancelled_at;
    expect(second.getTime()).toBe(first.getTime());
  });

  it('sem a confirmação dá 422 e nada muda', async () => {
    const id = await newEvent();

    const res = await cancel(id, orgA, {});

    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('Confirme');
    expect((await pool.query('SELECT cancelled_at FROM events WHERE id = $1', [id])).rows[0].cancelled_at).toBeNull();
  });

  it('o nome do evento na seção é escapado', async () => {
    const id = await newEvent({ name: '<img src=x onerror=alert(1)>' });

    const res = await get(`/organizador/eventos/${id}`, orgA);

    expect(res.body).not.toContain('<img src=x onerror=alert(1)>');
    expect(res.body).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

describe('evento cancelado de ponta a ponta', () => {
  it('confirmados viram estornados e pendentes cancelados, vistos em Meus ingressos', async () => {
    const id = await newEvent();
    await buy(id, '4000000000000001'); // confirma em 2 a 4 s
    await buy(id, '4000000000000003'); // pendente por 31 a 39 s
    await settleDueTickets(pool, new Date(NOW.getTime() + 5000));
    expect(await statuses(id)).toEqual(['confirmed', 'pending']);

    await cancel(id, orgA);

    expect(await statuses(id)).toEqual(['refunded', 'cancelled']);
    const mine = await get('/meus-ingressos', buyer);
    expect(mine.body).toContain('estornado');
    expect(mine.body).toContain('cancelado');
    expect(mine.body).not.toContain('confirmado');
    expect(mine.body).not.toContain('pendente');
  });

  it('resposta do gateway depois do cancelamento não muda status', async () => {
    const id = await newEvent();
    await buy(id, '4000000000000003');
    await buy(id, '4000000000000001');
    await cancel(id, orgA);

    await settleDueTickets(pool, new Date(NOW.getTime() + 45000));

    expect(await statuses(id)).toEqual(['cancelled', 'cancelled']);
  });

  it('sai da vitrine, não vende, não edita, não republica e tem zero vagas', async () => {
    const id = await newEvent({ name: 'Festa Cancelada' });
    const keep = await newEvent({ name: 'Festa Ativa' });
    await cancel(id, orgA);

    const showcase = await get('/');
    expect(showcase.body).not.toContain('Festa Cancelada');
    expect(showcase.body).toContain('Festa Ativa');
    expect((await listOnSale(pool)).map((e) => e.id)).toEqual([keep]);

    const sale = await buy(id, '4000000000000001');
    expect(sale.statusCode).toBe(404);
    expect(await statuses(id)).toEqual([]);

    const edit = await post(
      `/organizador/eventos/${id}/editar`,
      { name: 'Outro', startsAt: '2031-01-15T20:00', venue: 'Y', capacity: '9', price: '10,00' },
      orgA,
    );
    expect(edit.statusCode).toBe(409);
    const publish = await post(`/organizador/eventos/${id}/publicar`, {}, orgA);
    expect(publish.statusCode).toBe(409);
    const { rows } = await pool.query('SELECT name, capacity FROM events WHERE id = $1', [id]);
    expect(rows[0]).toEqual({ name: 'Festa Cancelada', capacity: 5 });

    const manage = await get(`/organizador/eventos/${id}`, orgA);
    expect(manage.body).toContain('Cancelado');
    expect(manage.body).not.toContain('Publicar');
  });
});
