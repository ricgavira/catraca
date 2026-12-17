import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../src/db/seed.js';
import { availableSeats, createEvent, lockEvent, occupiedSeats, publishEvent, updateEvent } from '../../src/events/service.js';
import { tx } from '../../src/db/tx.js';
import { purchase } from '../../src/tickets/purchase.js';
import { settleDueTickets } from '../../src/tickets/gateway.js';
import { testPool } from '../helpers.js';

let pool: Pool;
let organizer: string;
let buyer: string;
const NOW = new Date('2026-12-16T12:00:00-03:00');
const deps = { now: () => NOW, random: () => 0.5, delayScale: 1 };
const GOOD = '4000000000000001';

const values = (capacity: number, priceCents = 10000) => ({
  name: 'Show',
  startsAt: new Date('2030-01-15T20:00:00-03:00'),
  venue: 'Bar',
  capacity,
  priceCents,
});

async function publishedEvent(capacity: number, priceCents = 10000): Promise<string> {
  const event = await createEvent(pool, organizer, values(capacity, priceCents));
  await publishEvent(pool, organizer, event.id, NOW);
  return event.id;
}

const buy = (eventId: string, over: Partial<{ cardNumber: string; buyerEmail: string }> = {}) =>
  purchase(
    pool,
    { eventId, buyerUserId: buyer, buyerEmail: 'participante@catraca.test', cardNumber: GOOD, ...over },
    deps,
  );

beforeAll(async () => {
  pool = await testPool();
  await seed(pool);
  const id = async (email: string) =>
    (await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0]!.id;
  organizer = await id('org-a@catraca.test');
  buyer = await id('participante@catraca.test');
});
beforeEach(async () => {
  await pool.query('DELETE FROM tickets; DELETE FROM events');
});
afterAll(() => pool?.end());

const ticketCount = async () => Number((await pool.query('SELECT count(*) FROM tickets')).rows[0].count);

describe('purchase', () => {
  it('compra nasce pending e ocupa vaga', async () => {
    const eventId = await publishedEvent(5);

    const res = await buy(eventId);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.status).toBe('pending');
    expect(res.ticketId).toMatch(/^tkt_[a-z0-9]+$/);
    expect(res.code).toMatch(/^[A-Z0-9]{8}$/);
    const { rows } = await pool.query('SELECT * FROM tickets WHERE id = $1', [res.ticketId]);
    expect(rows[0]).toMatchObject({
      code: res.code,
      event_id: eventId,
      buyer_user_id: buyer,
      buyer_email: 'participante@catraca.test',
      price_cents: 10000,
      status: 'pending',
      gateway_outcome: 'approved',
    });
    expect(await occupiedSeats(pool, eventId)).toBe(1);
  });

  it('o horário do gateway é agora mais o atraso vezes delayScale', async () => {
    const eventId = await publishedEvent(5);

    const normal = await buy(eventId); // random 0.5: 3000 ms
    const scaled = await purchase(
      pool,
      { eventId, buyerUserId: buyer, buyerEmail: 'a@b.co', cardNumber: '4000000000000004' },
      { ...deps, delayScale: 0.01 },
    ); // 35000 ms * 0.01

    const due = async (r: typeof normal) =>
      r.ok
        ? (await pool.query('SELECT gateway_due_at FROM tickets WHERE id = $1', [r.ticketId])).rows[0]
            .gateway_due_at.getTime() - NOW.getTime()
        : NaN;
    expect(await due(normal)).toBe(3000);
    expect(await due(scaled)).toBe(350);
  });

  it('cartão com 15 dígitos não cria ingresso', async () => {
    const eventId = await publishedEvent(5);

    for (const cardNumber of ['400000000000000', '40000000000000011', 'abcdabcdabcdabcd', '', '4000000000000001x']) {
      expect(await buy(eventId, { cardNumber })).toEqual({ ok: false, error: 'invalid_request' });
    }
    expect(await ticketCount()).toBe(0);
  });

  it('e-mail inválido não cria ingresso', async () => {
    const eventId = await publishedEvent(5);

    expect(await buy(eventId, { buyerEmail: 'sem-arroba' })).toEqual({ ok: false, error: 'invalid_request' });
    expect(await ticketCount()).toBe(0);
  });

  it('a ordem dos erros é invalid_request, event_not_available, sold_out', async () => {
    // inválido vence evento inexistente
    expect(await buy('evt_nao_existe', { cardNumber: '123' })).toEqual({ ok: false, error: 'invalid_request' });
    expect(await buy('evt_nao_existe')).toEqual({ ok: false, error: 'event_not_available' });

    // evento cancelado e esgotado: event_not_available vence sold_out
    const eventId = await publishedEvent(1);
    expect((await buy(eventId)).ok).toBe(true);
    expect(await buy(eventId)).toEqual({ ok: false, error: 'sold_out' });
    await pool.query('UPDATE events SET cancelled_at = now() WHERE id = $1', [eventId]);
    expect(await buy(eventId)).toEqual({ ok: false, error: 'event_not_available' });
  });

  it('rascunho não vende', async () => {
    const event = await createEvent(pool, organizer, values(5));

    expect(await buy(event.id)).toEqual({ ok: false, error: 'event_not_available' });
    expect(await ticketCount()).toBe(0);
  });

  it('sem vaga responde sold_out e não cria ingresso', async () => {
    const eventId = await publishedEvent(2);
    await buy(eventId);
    await buy(eventId);

    expect(await buy(eventId)).toEqual({ ok: false, error: 'sold_out' });
    expect(await ticketCount()).toBe(2);
  });

  it('recusa libera a vaga', async () => {
    const eventId = await publishedEvent(1);
    const first = await purchase(
      pool,
      { eventId, buyerUserId: buyer, buyerEmail: 'a@b.co', cardNumber: '4000000000000002' },
      deps,
    );
    expect(first.ok).toBe(true);
    expect(await buy(eventId)).toEqual({ ok: false, error: 'sold_out' });

    await settleDueTickets(pool, new Date(NOW.getTime() + 5000));

    expect(await occupiedSeats(pool, eventId)).toBe(0);
    expect((await buy(eventId)).ok).toBe(true);
  });

  it('aprovado confirma e continua ocupando a vaga', async () => {
    const eventId = await publishedEvent(1);
    await buy(eventId);

    await settleDueTickets(pool, new Date(NOW.getTime() + 5000));

    const { rows } = await pool.query('SELECT status FROM tickets');
    expect(rows[0].status).toBe('confirmed');
    expect(await buy(eventId)).toEqual({ ok: false, error: 'sold_out' });
  });

  it('preço pago não muda quando o evento muda', async () => {
    const eventId = await publishedEvent(5, 10000);
    const first = await buy(eventId);

    await updateEvent(pool, organizer, eventId, values(5, 15000));
    const second = await buy(eventId);

    const price = async (r: typeof first) =>
      r.ok ? (await pool.query('SELECT price_cents FROM tickets WHERE id = $1', [r.ticketId])).rows[0].price_cents : null;
    expect(await price(first)).toBe(10000);
    expect(await price(second)).toBe(15000);
  });

  it('códigos são únicos entre muitas compras', async () => {
    const eventId = await publishedEvent(40);
    await Promise.all(Array.from({ length: 40 }, () => buy(eventId)));

    const { rows } = await pool.query('SELECT count(DISTINCT code)::int AS n FROM tickets');
    expect(rows[0].n).toBe(40);
  });

  it('a compra que esperava a trava conta depois do commit de quem a segurava (sold_out)', async () => {
    const eventId = await publishedEvent(1);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const held = new Promise<void>((r) => (locked = r));

    // Quem segura a trava ocupa a única vaga e só então comita.
    const holder = tx(pool, async (c) => {
      await lockEvent(c, eventId);
      locked();
      await gate;
      await c.query(
        `INSERT INTO tickets (id, code, event_id, buyer_email, price_cents, status, gateway_outcome, gateway_due_at)
         VALUES ('tkt_holder', 'HOLDER01', $1, 'x@example.com', 10000, 'pending', 'approved', now())`,
        [eventId],
      );
    });
    await held;
    let done = false;
    const waiting = buy(eventId).then((r) => ((done = true), r));
    await new Promise((r) => setTimeout(r, 150));
    expect(done).toBe(false);

    release();
    await holder;
    expect(await waiting).toEqual({ ok: false, error: 'sold_out' });
    expect(await ticketCount()).toBe(1);
  });

  it('colisão de código: a primeira tentativa colide com um ingresso existente e a segunda passa', async () => {
    const eventId = await publishedEvent(5);
    await pool.query(
      `INSERT INTO tickets (id, code, event_id, buyer_email, price_cents, status, gateway_outcome, gateway_due_at)
       VALUES ('tkt_existente', 'COLIDE01', $1, 'x@example.com', 10000, 'declined', 'declined', now())`,
      [eventId],
    );
    const codes = ['COLIDE01', 'NOVOCOD2'];
    let calls = 0;

    const res = await purchase(
      pool,
      { eventId, buyerUserId: buyer, buyerEmail: 'a@b.co', cardNumber: GOOD },
      { ...deps, generateCode: () => codes[calls++]! },
    );

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.code).toBe('NOVOCOD2');
    expect(calls).toBe(2);
    expect(await ticketCount()).toBe(2);
  });
});

describe('concorrência', () => {
  it('30 compras simultâneas com lotação 5 dão 5 ok e 25 sold_out, em 10 eventos seguidos', async () => {
    for (let round = 0; round < 10; round++) {
      const eventId = await publishedEvent(5);

      const results = await Promise.all(Array.from({ length: 30 }, () => buy(eventId)));

      expect(results.filter((r) => r.ok)).toHaveLength(5);
      expect(results.filter((r) => !r.ok && r.error === 'sold_out')).toHaveLength(25);
      const event = (await pool.query('SELECT * FROM events WHERE id = $1', [eventId])).rows[0];
      expect(availableSeats(event, await occupiedSeats(pool, eventId))).toBe(0);
      expect(await occupiedSeats(pool, eventId)).toBe(5);
    }
  });

  it('o mesmo participante enviando duas vezes ao mesmo tempo é seguro (nunca passa da lotação)', async () => {
    const eventId = await publishedEvent(1);

    const results = await Promise.all([buy(eventId), buy(eventId)]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await occupiedSeats(pool, eventId)).toBe(1);
  });
});
