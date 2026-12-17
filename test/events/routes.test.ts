import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../../src/db/id.js';
import { seed } from '../../src/db/seed.js';
import { testApp, testPool } from '../helpers.js';

let pool: Pool;
let app: FastifyInstance;
let orgA: string;
let orgB: string;
let participant: string;
const NOW = new Date('2026-12-16T12:00:00-03:00');

beforeAll(async () => {
  pool = await testPool();
  await seed(pool);
  app = testApp(pool, { now: () => NOW });
  orgA = await signIn('org-a@catraca.test');
  orgB = await signIn('org-b@catraca.test');
  participant = await signIn('participante@catraca.test');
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

const form = {
  name: 'Show do Bar',
  startsAt: '2030-01-15T20:00',
  venue: 'Bar do Zé',
  capacity: '5',
  price: '100,00',
};

/** Cria pelo formulário e devolve o id do evento. */
async function create(session: string, over: Record<string, string> = {}): Promise<string> {
  const res = await post('/organizador/eventos/novo', { ...form, ...over }, session);
  expect(res.statusCode).toBe(302);
  return /\/organizador\/eventos\/(.+)$/.exec(String(res.headers.location))![1]!;
}
const publish = (id: string, session: string) => post(`/organizador/eventos/${id}/publicar`, {}, session);
const rowOf = async (id: string) =>
  (await pool.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];
const eventCount = async () => Number((await pool.query('SELECT count(*) FROM events')).rows[0].count);

async function addTicket(eventId: string, status: string) {
  await pool.query(
    `INSERT INTO tickets (id, code, event_id, buyer_email, price_cents, status, gateway_outcome, gateway_due_at)
     VALUES ($1, $2, $3, 'x@example.com', 10000, $4, 'approved', now())`,
    [newId('tkt'), Math.random().toString(36).slice(2, 10).toUpperCase().padEnd(8, 'X'), eventId, status],
  );
}

describe('vitrine', () => {
  it('sem eventos mostra a lista vazia e não diz que esgotou', async () => {
    const res = await get('/');

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Nenhum evento à venda');
    expect(res.body).not.toContain('Ingressos esgotados');
  });

  it('rascunho não aparece na vitrine e publicado aparece', async () => {
    const id = await create(orgA);

    expect((await get('/')).body).not.toContain('Show do Bar');
    expect((await publish(id, orgA)).statusCode).toBe(302);

    const page = (await get('/')).body;
    expect(page).toContain('Show do Bar');
    expect(page).toContain('Bar do Zé');
    expect(page).toContain('R$ 100,00');
    expect(page).toContain('15/01/2030 20:00');
    expect(page).toContain('5 vagas disponíveis');
    expect(page).not.toContain('Ingressos esgotados');
    expect(page).not.toContain('Nenhum evento');
  });

  it('"Ingressos esgotados" só com 0 vaga; cancelado sai da vitrine', async () => {
    const id = await create(orgA, { capacity: '2' });
    await publish(id, orgA);
    await addTicket(id, 'pending');
    expect((await get('/')).body).toContain('1 vaga disponível');
    expect((await get('/')).body).not.toContain('Ingressos esgotados');
    await addTicket(id, 'confirmed');

    const sold = (await get('/')).body;
    expect(sold).toContain('Show do Bar');
    expect(sold).toContain('Ingressos esgotados');
    expect(sold).not.toContain('vagas disponíveis');

    await pool.query('UPDATE events SET cancelled_at = now() WHERE id = $1', [id]);
    expect((await get('/')).body).not.toContain('Show do Bar');
  });

  it('escapa o nome do evento', async () => {
    const id = await create(orgA, { name: '<script>alert(1)</script>' });
    await publish(id, orgA);

    const page = (await get('/')).body;

    expect(page).not.toContain('<script>alert(1)');
    expect(page).toContain('&lt;script&gt;');
  });
});

describe('criar', () => {
  it('o formulário tem os cinco campos, com datetime-local', async () => {
    const res = await get('/organizador/eventos/novo', orgA);

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('action="/organizador/eventos/novo"');
    expect(res.body).toContain('type="datetime-local"');
    for (const f of ['name', 'startsAt', 'venue', 'capacity', 'price']) {
      expect(res.body).toContain(`name="${f}"`);
    }
  });

  it('cria um rascunho registrado como do organizador, com preço em centavos', async () => {
    const id = await create(orgA);

    const row = await rowOf(id);
    expect(row).toMatchObject({ name: 'Show do Bar', venue: 'Bar do Zé', capacity: 5, price_cents: 10000, published_at: null });
    expect(row.starts_at.toISOString()).toBe('2030-01-15T23:00:00.000Z');
    const owner = await pool.query('SELECT email FROM users WHERE id = $1', [row.organizer_id]);
    expect(owner.rows[0].email).toBe('org-a@catraca.test');
    expect((await get('/organizador', orgA)).body).toContain('Show do Bar');
    expect((await get('/organizador', orgB)).body).not.toContain('Show do Bar');
  });

  it('preço "100,00" vira 10000; "0", "-1" e lotação "1.5" são rejeitados', async () => {
    const bad: Record<string, string>[] = [
      { price: '0' },
      { price: '-1' },
      { price: '0,00' },
      { price: 'abc' },
      { capacity: '1.5' },
      { capacity: '0' },
      { capacity: '-3' },
      { capacity: '' },
    ];
    for (const over of bad) {
      const res = await post('/organizador/eventos/novo', { ...form, ...over }, orgA);
      expect(res.statusCode, JSON.stringify(over)).toBe(422);
      expect(res.body).toMatch(/Preço|Lotação/);
      expect(res.body).toContain('value="Show do Bar"');
    }
    expect(await eventCount()).toBe(0);

    const id = await create(orgA, { price: '100,00' });
    expect((await rowOf(id)).price_cents).toBe(10000);
    const id2 = await create(orgA, { price: '100.5' });
    expect((await rowOf(id2)).price_cents).toBe(10050);
  });

  it('data no passado é rejeitada ao criar e editar', async () => {
    const res = await post('/organizador/eventos/novo', { ...form, startsAt: '2026-01-01T10:00' }, orgA);
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('no futuro');
    expect(await eventCount()).toBe(0);

    const id = await create(orgA);
    const edit = await post(`/organizador/eventos/${id}/editar`, { ...form, startsAt: '2026-01-01T10:00', name: 'Mudou' }, orgA);
    expect(edit.statusCode).toBe(422);
    expect(edit.body).toContain('no futuro');
    expect((await rowOf(id)).name).toBe('Show do Bar');
  });

  it('nome e local vazios são rejeitados', async () => {
    expect((await post('/organizador/eventos/novo', { ...form, name: ' ' }, orgA)).statusCode).toBe(422);
    expect((await post('/organizador/eventos/novo', { ...form, venue: '' }, orgA)).statusCode).toBe(422);
    expect(await eventCount()).toBe(0);
  });
});

describe('página de gestão', () => {
  it('mostra os dados, o estado, o formulário de edição e o botão publicar', async () => {
    const id = await create(orgA);

    const res = await get(`/organizador/eventos/${id}`, orgA);

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Show do Bar');
    expect(res.body).toContain('Rascunho');
    expect(res.body).toContain(`action="/organizador/eventos/${id}/editar"`);
    expect(res.body).toContain('value="100,00"');
    expect(res.body).toContain('value="2030-01-15T20:00"');
    expect(res.body).toContain('type="datetime-local"');
    expect(res.body).toContain(`action="/organizador/eventos/${id}/publicar"`);

    await publish(id, orgA);
    const published = (await get(`/organizador/eventos/${id}`, orgA)).body;
    expect(published).toContain('Publicado');
    expect(published).not.toContain(`/publicar"`);
  });

  it('escapa o nome do evento na página de gestão', async () => {
    const id = await create(orgA, { name: '<script>alert(1)</script>' });

    const body = (await get(`/organizador/eventos/${id}`, orgA)).body;

    expect(body).not.toContain('<script>alert(1)');
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('editar muda o evento e volta para a página', async () => {
    const id = await create(orgA);

    const res = await post(`/organizador/eventos/${id}/editar`, { ...form, price: '120,00', capacity: '8' }, orgA);

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`/organizador/eventos/${id}`);
    expect(await rowOf(id)).toMatchObject({ price_cents: 12000, capacity: 8 });
    expect((await get(`/organizador/eventos/${id}`, orgA)).body).toContain('value="120,00"');
  });

  it('erro de edição devolve o formulário com o que foi digitado', async () => {
    const id = await create(orgA);

    const res = await post(`/organizador/eventos/${id}/editar`, { ...form, name: 'Outro', price: '0' }, orgA);

    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('Preço');
    expect(res.body).toContain('value="Outro"');
    expect((await rowOf(id)).name).toBe('Show do Bar');
  });

  it('lotação abaixo das ocupadas é rejeitada e aumento é aceito', async () => {
    const id = await create(orgA);
    await publish(id, orgA);
    await addTicket(id, 'pending');
    await addTicket(id, 'confirmed');
    await addTicket(id, 'declined');
    const edit = (capacity: string) => post(`/organizador/eventos/${id}/editar`, { ...form, capacity }, orgA);

    const low = await edit('1');
    expect(low.statusCode).toBe(422);
    expect(low.body).toContain('vagas ocupadas');
    expect((await rowOf(id)).capacity).toBe(5);

    expect((await edit('2')).statusCode).toBe(302);
    expect((await edit('9')).statusCode).toBe(302);
    expect((await rowOf(id)).capacity).toBe(9);
    expect((await get('/')).body).toContain('7 vagas disponíveis');
  });

  it('evento cancelado não edita nem publica (409) mas a página abre', async () => {
    const id = await create(orgA);
    await pool.query('UPDATE events SET cancelled_at = now() WHERE id = $1', [id]);

    const edit = await post(`/organizador/eventos/${id}/editar`, { ...form, name: 'Mudou' }, orgA);
    const pub = await publish(id, orgA);
    const page = await get(`/organizador/eventos/${id}`, orgA);

    expect(edit.statusCode).toBe(409);
    expect(pub.statusCode).toBe(409);
    expect((await rowOf(id)).name).toBe('Show do Bar');
    expect((await rowOf(id)).published_at).toBeNull();
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Cancelado');
    expect(page.body).not.toContain('/editar"');
  });
});

describe('acesso (R13)', () => {
  it('evento de outro organizador responde 404 sem o nome do evento', async () => {
    const id = await create(orgA, { name: 'Segredo Absoluto' });
    const targets = [
      () => get(`/organizador/eventos/${id}`, orgB),
      () => post(`/organizador/eventos/${id}/editar`, { ...form, name: 'Invadido' }, orgB),
      () => post(`/organizador/eventos/${id}/publicar`, {}, orgB),
    ];

    for (const call of targets) {
      const res = await call();
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toContain('Segredo Absoluto');
    }
    expect(await rowOf(id)).toMatchObject({ name: 'Segredo Absoluto', published_at: null });
    expect((await get('/organizador', orgB)).body).not.toContain('Segredo Absoluto');
    expect((await get('/', orgB)).body).not.toContain('Segredo Absoluto');
  });

  it('evento inexistente responde 404', async () => {
    expect((await get('/organizador/eventos/nao-existe', orgA)).statusCode).toBe(404);
    expect((await post('/organizador/eventos/nao-existe/editar', form, orgA)).statusCode).toBe(404);
    expect((await publish('nao-existe', orgA)).statusCode).toBe(404);
  });

  it('visitante é redirecionado e participante recebe 403 em todas as rotas', async () => {
    const id = await create(orgA);
    const calls = [
      (s?: string) => get('/organizador', s),
      (s?: string) => get('/organizador/eventos/novo', s),
      (s?: string) => post('/organizador/eventos/novo', form, s),
      (s?: string) => get(`/organizador/eventos/${id}`, s),
      (s?: string) => post(`/organizador/eventos/${id}/editar`, { ...form, name: 'X' }, s),
      (s?: string) => post(`/organizador/eventos/${id}/publicar`, {}, s),
    ];

    for (const call of calls) {
      const visitor = await call();
      expect(visitor.statusCode).toBe(302);
      expect(visitor.headers.location).toBe('/entrar');
      expect((await call(participant)).statusCode).toBe(403);
    }
    expect(await eventCount()).toBe(1);
    expect(await rowOf(id)).toMatchObject({ name: 'Show do Bar', published_at: null });
  });
});
