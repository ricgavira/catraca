import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eventDashboard } from '../../src/dashboard/service.js';
import { seed } from '../../src/db/seed.js';
import { settleDueTickets } from '../../src/tickets/gateway.js';
import { testApp, testPool } from '../helpers.js';

const NOW = new Date('2026-12-16T12:00:00-03:00');
const LATER = new Date(NOW.getTime() + 60_000);
const KEY = 'test-key';
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

let pool: Pool;
let app: FastifyInstance;
let orgA: string;
let orgB: string;
let participant: string;
let orgAId: string;
let orgBId: string;
let n = 0;

async function signIn(email: string): Promise<string> {
  const login = testApp(pool, { now: () => NOW });
  const res = await login.inject({
    method: 'POST',
    url: '/entrar',
    headers: FORM,
    payload: new URLSearchParams({ email, password: 'catraca123' }).toString(),
  });
  await login.close();
  return res.cookies.find((c) => c.name === 'session')!.value;
}

async function mkEvent(
  organizerId: string,
  opts: { capacity?: number; priceCents?: number; name?: string; cancelled?: boolean } = {},
): Promise<string> {
  const id = `evt_pn${++n}`;
  await pool.query(
    `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents, published_at, cancelled_at)
     VALUES ($1, $2, $3, '2030-01-15T20:00:00-03:00', 'Bar', $4, $5, now(), $6)`,
    [
      id,
      organizerId,
      opts.name ?? 'Show do Painel',
      opts.capacity ?? 50,
      opts.priceCents ?? 10000,
      opts.cancelled ? new Date() : null,
    ],
  );
  return id;
}

async function mkTicket(
  eventId: string,
  status: string,
  priceCents = 10000,
  checkedIn = false,
): Promise<string> {
  const code = `PN${String(++n).padStart(6, '0')}`;
  await pool.query(
    `INSERT INTO tickets (id, code, event_id, buyer_email, price_cents, status, checked_in_at, gateway_outcome, gateway_due_at)
     VALUES ($1, $2, $3, 'participante@catraca.test', $4, $5, $6, 'approved', now())`,
    [`tkt_pn${n}`, code, eventId, priceCents, status, checkedIn ? new Date() : null],
  );
  return code;
}

const manage = (session: string | undefined, eventId: string) =>
  app.inject({ url: `/organizador/eventos/${eventId}`, cookies: session ? { session } : {} });

/** Os seis números como a página os mostra: `data-metric` -> texto. */
function metrics(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<dd data-metric="([a-z]+)">([^<]*)<\/dd>/g)) out[m[1]!] = m[2]!;
  return out;
}

async function panel(eventId: string, session = orgA) {
  const res = await manage(session, eventId);
  expect(res.statusCode).toBe(200);
  return metrics(res.body);
}

const apiBuy = (eventId: string, cardNumber = '4000000000000001', buyerEmail = 'api@example.com') =>
  app.inject({
    method: 'POST',
    url: `/api/partner/events/${eventId}/purchases`,
    headers: { 'x-api-key': KEY, 'content-type': 'application/json' },
    payload: JSON.stringify({ buyerEmail, cardNumber }),
  });

const webBuy = (eventId: string, card = '4000000000000001') =>
  app.inject({
    method: 'POST',
    url: `/eventos/${eventId}/comprar`,
    headers: FORM,
    cookies: { session: participant },
    payload: new URLSearchParams({ card }).toString(),
  });

const settle = () => settleDueTickets(pool, LATER);

beforeAll(async () => {
  pool = await testPool();
  await seed(pool);
  orgA = await signIn('org-a@catraca.test');
  orgB = await signIn('org-b@catraca.test');
  participant = await signIn('participante@catraca.test');
  const id = async (email: string) =>
    (await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0]!.id;
  orgAId = await id('org-a@catraca.test');
  orgBId = await id('org-b@catraca.test');
});
beforeEach(() => {
  app = testApp(pool, { now: () => NOW, partnerKey: KEY });
});
afterEach(async () => {
  await app.close();
});
afterAll(async () => {
  await pool.end();
});

describe('eventDashboard: definições de R12', () => {
  it('3 confirmados a 10000, 10000 e 15000 dão receita 35000 e o texto "R$ 350,00" (F07-AC2)', async () => {
    const ev = await mkEvent(orgAId, { capacity: 3 });
    await mkTicket(ev, 'confirmed', 10000);
    await mkTicket(ev, 'confirmed', 10000);
    await mkTicket(ev, 'confirmed', 15000);
    expect(await eventDashboard(pool, ev)).toEqual({
      confirmed: 3,
      pending: 0,
      checkIns: 0,
      availableSeats: 0,
      revenueCents: 35000,
      refunded: 0,
    });
    expect(await panel(ev)).toEqual({
      confirmed: '3',
      pending: '0',
      checkins: '0',
      available: '0',
      revenue: 'R$ 350,00',
      refunded: '0',
    });
  });

  it('evento sem ingressos: tudo zero e vagas iguais à lotação', async () => {
    const ev = await mkEvent(orgAId, { capacity: 7 });
    expect(await eventDashboard(pool, ev)).toEqual({
      confirmed: 0,
      pending: 0,
      checkIns: 0,
      availableSeats: 7,
      revenueCents: 0,
      refunded: 0,
    });
    expect((await panel(ev)).revenue).toBe('R$ 0,00');
  });

  it('pendente conta como pendente e ocupa vaga, mas não entra na receita', async () => {
    const ev = await mkEvent(orgAId, { capacity: 5 });
    await mkTicket(ev, 'pending', 10000);
    await mkTicket(ev, 'confirmed', 10000);
    const d = await eventDashboard(pool, ev);
    expect(d).toMatchObject({ confirmed: 1, pending: 1, availableSeats: 3, revenueCents: 10000 });
  });

  it('recusado e cancelado não entram em número algum e liberam a vaga', async () => {
    const ev = await mkEvent(orgAId, { capacity: 4 });
    await mkTicket(ev, 'declined');
    await mkTicket(ev, 'cancelled');
    expect(await eventDashboard(pool, ev)).toEqual({
      confirmed: 0,
      pending: 0,
      checkIns: 0,
      availableSeats: 4,
      revenueCents: 0,
      refunded: 0,
    });
  });

  it('check-ins contam só confirmados; estornado que já tinha entrado não conta', async () => {
    const ev = await mkEvent(orgAId, { capacity: 10 });
    await mkTicket(ev, 'confirmed', 10000, true);
    await mkTicket(ev, 'confirmed', 10000, false);
    await mkTicket(ev, 'refunded', 10000, true);
    await mkTicket(ev, 'pending', 10000, true); // estado impossível, mas não pode contar
    const d = await eventDashboard(pool, ev);
    expect(d.checkIns).toBe(1);
    expect(d.confirmed).toBe(2); // confirmados incluem o que já entrou
    expect(d.refunded).toBe(1);
  });

  it('receita soma o preço de cada ingresso, não o preço atual do evento', async () => {
    const ev = await mkEvent(orgAId, { capacity: 5, priceCents: 99999 });
    await mkTicket(ev, 'confirmed', 10000);
    await mkTicket(ev, 'confirmed', 15000);
    await mkTicket(ev, 'refunded', 77700);
    expect((await eventDashboard(pool, ev)).revenueCents).toBe(25000);
  });

  it('cancelado: zeros e Estornados com os antigos confirmados, até os que tinham entrado', async () => {
    const ev = await mkEvent(orgAId, { capacity: 5, priceCents: 5000 });
    await mkTicket(ev, 'refunded', 5000, true);
    await mkTicket(ev, 'cancelled', 5000);
    await pool.query('UPDATE events SET cancelled_at = now() WHERE id = $1', [ev]);
    expect(await eventDashboard(pool, ev)).toEqual({
      confirmed: 0,
      pending: 0,
      checkIns: 0,
      availableSeats: 0,
      revenueCents: 0,
      refunded: 1,
    });
    expect(await panel(ev)).toEqual({
      confirmed: '0',
      pending: '0',
      checkins: '0',
      available: '0',
      revenue: 'R$ 0,00',
      refunded: '1',
    });
  });

  it('vagas nunca ficam negativas (lotação abaixo das ocupadas)', async () => {
    const ev = await mkEvent(orgAId, { capacity: 1 });
    await mkTicket(ev, 'confirmed');
    await mkTicket(ev, 'confirmed');
    expect((await eventDashboard(pool, ev)).availableSeats).toBe(0);
  });

  it('evento inexistente devolve zeros', async () => {
    expect(await eventDashboard(pool, 'evt_nao_existe')).toEqual({
      confirmed: 0,
      pending: 0,
      checkIns: 0,
      availableSeats: 0,
      revenueCents: 0,
      refunded: 0,
    });
  });

  it('é uma única consulta agregada, sem contadores', async () => {
    const ev = await mkEvent(orgAId, { capacity: 2 });
    await mkTicket(ev, 'confirmed');
    const sql: string[] = [];
    const spy = {
      query: ((text: string, values?: unknown[]) => {
        sql.push(text);
        return pool.query(text, values);
      }) as Pool['query'],
    };
    await eventDashboard(spy, ev);
    expect(sql).toHaveLength(1);
    expect(sql[0]).toMatch(/count\(.*\)\s+FILTER/i);
    expect(sql[0]).toMatch(/sum\(/i);
  });
});

describe('integração: vitrine, API, check-in e cancelamento', () => {
  it('vendas da API e da vitrine somam juntas (X-9)', async () => {
    const ev = await mkEvent(orgAId, { capacity: 6, priceCents: 10000 });
    expect((await webBuy(ev)).statusCode).toBe(302);
    expect((await apiBuy(ev)).statusCode).toBe(202);
    expect((await apiBuy(ev, '4000000000000004', 'lento@example.com')).statusCode).toBe(202);
    expect(await panel(ev)).toMatchObject({ confirmed: '0', pending: '3', available: '3', revenue: 'R$ 0,00' });
    await settle();
    // 0004 fica recusado (declined) no gateway: libera a vaga; os dois 0001 confirmam.
    expect(await eventDashboard(pool, ev)).toEqual({
      confirmed: 2,
      pending: 0,
      checkIns: 0,
      availableSeats: 4,
      revenueCents: 20000,
      refunded: 0,
    });
    expect(await panel(ev)).toMatchObject({ confirmed: '2', pending: '0', available: '4', revenue: 'R$ 200,00' });
  });

  it('mudar o preço de R$ 100,00 para R$ 150,00 no meio não reescreve o passado (F07-AC2)', async () => {
    const ev = await mkEvent(orgAId, { capacity: 2, priceCents: 10000 });
    await apiBuy(ev);
    await webBuy(ev);
    await settle();
    const edit = await app.inject({
      method: 'POST',
      url: `/organizador/eventos/${ev}/editar`,
      headers: FORM,
      cookies: { session: orgA },
      payload: new URLSearchParams({
        name: 'Show do Painel',
        startsAt: '2030-01-15T20:00',
        venue: 'Bar',
        capacity: '3',
        price: '150,00',
      }).toString(),
    });
    expect(edit.statusCode).toBe(302);
    await apiBuy(ev, '4000000000000001', 'novo@example.com');
    await settle();
    expect(await panel(ev)).toEqual({
      confirmed: '3',
      pending: '0',
      checkins: '0',
      available: '0',
      revenue: 'R$ 350,00',
      refunded: '0',
    });
  });

  it('Entrada liberada aumenta Check-ins; segundo uso não (X-10)', async () => {
    const ev = await mkEvent(orgAId, { capacity: 3 });
    const code = await mkTicket(ev, 'confirmed');
    const pending = await mkTicket(ev, 'pending');
    const checkin = (c: string) =>
      app.inject({
        method: 'POST',
        url: `/organizador/eventos/${ev}/checkin`,
        headers: FORM,
        cookies: { session: orgA },
        payload: new URLSearchParams({ code: c }).toString(),
      });
    expect((await panel(ev)).checkins).toBe('0');
    expect((await checkin(code)).body).toContain('Entrada liberada');
    expect((await panel(ev)).checkins).toBe('1');
    expect((await checkin(code)).body).toContain('Ingresso já utilizado');
    expect((await checkin(pending)).body).toContain('Ingresso não confirmado');
    expect(await panel(ev)).toMatchObject({ confirmed: '1', pending: '1', checkins: '1' });
  });

  it('cancelar zera tudo e Estornados conta os confirmados, inclusive o que entrou (X-11, X-12, X-13)', async () => {
    const ev = await mkEvent(orgAId, { capacity: 5, priceCents: 5000 });
    const entered = await mkTicket(ev, 'confirmed', 5000, true);
    await mkTicket(ev, 'confirmed', 5000);
    await mkTicket(ev, 'pending', 5000);
    const other = await mkEvent(orgBId, { capacity: 2 });
    const foreign = await mkTicket(other, 'confirmed');
    const cancel = await app.inject({
      method: 'POST',
      url: `/organizador/eventos/${ev}/cancelar`,
      headers: FORM,
      cookies: { session: orgA },
      payload: 'confirm=sim',
    });
    expect(cancel.statusCode).toBe(302);
    expect(await panel(ev)).toEqual({
      confirmed: '0',
      pending: '0',
      checkins: '0',
      available: '0',
      revenue: 'R$ 0,00',
      refunded: '2',
    });
    const ci = (c: string) =>
      app.inject({
        method: 'POST',
        url: `/organizador/eventos/${ev}/checkin`,
        headers: FORM,
        cookies: { session: orgA },
        payload: new URLSearchParams({ code: c }).toString(),
      });
    expect((await ci(entered)).body).toContain('Evento cancelado');
    expect((await ci(foreign)).body).toContain('Ingresso inválido para este evento');
    expect((await apiBuy(ev)).statusCode).toBe(404);
    expect((await apiBuy(ev)).json()).toEqual({ error: 'event_not_available' });
    const list = await app.inject({ url: '/api/partner/events', headers: { 'x-api-key': KEY } });
    expect(list.body).not.toContain(ev);
    // o outro evento não mexeu
    expect((await eventDashboard(pool, other)).confirmed).toBe(1);
  });
});

describe('página de gestão (F07-AC3, R13)', () => {
  it('seção "painel" depois de check-in e cancelamento, com os seis rótulos exatos', async () => {
    const ev = await mkEvent(orgAId);
    const body = (await manage(orgA, ev)).body;
    const at = (s: string) => body.indexOf(`data-section="${s}"`);
    expect(at('checkin')).toBeGreaterThan(-1);
    expect(at('cancelamento')).toBeGreaterThan(at('checkin'));
    expect(at('painel')).toBeGreaterThan(at('cancelamento'));
    for (const label of [
      'Confirmados',
      'Pendentes',
      'Check-ins',
      'Vagas disponíveis',
      'Receita',
      'Estornados',
    ]) {
      expect(body).toContain(`<dt>${label}</dt>`);
    }
    expect(Object.keys(metrics(body))).toEqual([
      'confirmed',
      'pending',
      'checkins',
      'available',
      'revenue',
      'refunded',
    ]);
  });

  it('receita com vírgula decimal e ponto de milhar: R$ 1.234,50', async () => {
    const ev = await mkEvent(orgAId, { capacity: 5 });
    await mkTicket(ev, 'confirmed', 123450);
    expect((await panel(ev)).revenue).toBe('R$ 1.234,50');
  });

  it('atualiza ao recarregar: lê o banco a cada pedido', async () => {
    const ev = await mkEvent(orgAId, { capacity: 4 });
    expect((await panel(ev)).confirmed).toBe('0');
    await mkTicket(ev, 'confirmed');
    expect((await panel(ev)).confirmed).toBe('1');
    await pool.query("UPDATE tickets SET status = 'refunded' WHERE event_id = $1", [ev]);
    expect(await panel(ev)).toMatchObject({ confirmed: '0', refunded: '1', available: '4' });
  });

  it('evento cancelado ainda mostra o painel', async () => {
    const ev = await mkEvent(orgAId, { cancelled: true });
    expect((await panel(ev)).available).toBe('0');
  });

  it('outro organizador e evento inexistente: 404 iguais, sem número nem nome', async () => {
    const ev = await mkEvent(orgAId, { name: 'Segredo do Painel' });
    await mkTicket(ev, 'confirmed', 12300);
    const foreign = await manage(orgB, ev);
    const unknown = await manage(orgB, 'evt_nao_existe');
    expect(foreign.statusCode).toBe(404);
    expect(unknown.statusCode).toBe(404);
    expect(foreign.body).toBe(unknown.body);
    for (const text of ['Confirmados', 'Receita', 'data-metric', 'Segredo do Painel', '123,00']) {
      expect(foreign.body).not.toContain(text);
    }
  });

  it('visitante vai para /entrar e participante recebe 403, sem painel', async () => {
    const ev = await mkEvent(orgAId);
    const visitor = await manage(undefined, ev);
    expect(visitor.statusCode).toBe(302);
    expect(visitor.headers.location).toBe('/entrar');
    const part = await manage(participant, ev);
    expect(part.statusCode).toBe(403);
    expect(part.body).not.toContain('data-metric');
  });

  it('a lista do organizador não mostra o evento de outro', async () => {
    const ev = await mkEvent(orgAId, { name: 'Evento Só da A' });
    const res = await app.inject({ url: '/organizador', cookies: { session: orgB } });
    expect(res.body).not.toContain('Evento Só da A');
    expect(res.body).not.toContain(ev);
  });
});

describe('consistência com o banco (aleatória)', () => {
  // Gerador determinístico: mulberry32.
  function rng(seedValue: number) {
    let a = seedValue;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const STATUSES = ['pending', 'confirmed', 'declined', 'cancelled', 'refunded'] as const;

  it.each([1, 2, 3, 4, 5, 6])('rodada %i: a seção, o service e o banco concordam', async (round) => {
    const rand = rng(round * 7919);
    const cap = 5 + Math.floor(rand() * 40);
    const ev = await mkEvent(orgAId, { capacity: cap, priceCents: 10000 });
    const exp = { confirmed: 0, pending: 0, checkIns: 0, revenue: 0, refunded: 0 };
    const total = 10 + Math.floor(rand() * 40);
    for (let i = 0; i < total; i++) {
      const status = STATUSES[Math.floor(rand() * STATUSES.length)]!;
      const price = 1000 * (1 + Math.floor(rand() * 30)) + Math.floor(rand() * 100);
      const entered = rand() < 0.4 && (status === 'confirmed' || status === 'refunded');
      await mkTicket(ev, status, price, entered);
      if (status === 'confirmed') {
        exp.confirmed++;
        exp.revenue += price;
        if (entered) exp.checkIns++;
      }
      if (status === 'pending') exp.pending++;
      if (status === 'refunded') exp.refunded++;
    }
    const occupied = exp.confirmed + exp.pending;
    const available = Math.max(0, cap - occupied);

    const d = await eventDashboard(pool, ev);
    expect(d).toEqual({
      confirmed: exp.confirmed,
      pending: exp.pending,
      checkIns: exp.checkIns,
      availableSeats: available,
      revenueCents: exp.revenue,
      refunded: exp.refunded,
    });
    const m = await panel(ev);
    expect(m.confirmed).toBe(String(exp.confirmed));
    expect(m.pending).toBe(String(exp.pending));
    expect(m.checkins).toBe(String(exp.checkIns));
    expect(m.available).toBe(String(available));
    expect(m.refunded).toBe(String(exp.refunded));
    const reais = Math.trunc(exp.revenue / 100)
      .toString()
      .replace(/\B(?=(\d{3})+$)/g, '.');
    expect(m.revenue).toBe(`R$ ${reais},${String(exp.revenue % 100).padStart(2, '0')}`);
  });
});
