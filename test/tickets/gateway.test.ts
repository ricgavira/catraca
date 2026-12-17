import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../../src/db/id.js';
import { seed } from '../../src/db/seed.js';
import { settleDueTickets, simulateGateway } from '../../src/tickets/gateway.js';
import { gatewayTick } from '../../src/tickets/tick.js';
import { STATUS_LABEL } from '../../src/tickets/status.js';
import { testPool } from '../helpers.js';

describe('simulateGateway', () => {
  const card = (last4: string) => `400000000000${last4}`;
  const cases = [
    { last4: '0001', outcome: 'approved', min: 2000, max: 4000 },
    { last4: '0002', outcome: 'declined', min: 2000, max: 4000 },
    { last4: '0003', outcome: 'approved', min: 31000, max: 39000 },
    { last4: '0004', outcome: 'declined', min: 31000, max: 39000 },
    { last4: '1234', outcome: 'declined', min: 2000, max: 4000 },
    { last4: '9999', outcome: 'declined', min: 2000, max: 4000 },
  ] as const;

  it.each(cases)('final $last4: $outcome, atraso de $min a $max ms', (c) => {
    const low = simulateGateway(card(c.last4), () => 0);
    const high = simulateGateway(card(c.last4), () => 0.999999);

    expect(low.outcome).toBe(c.outcome);
    expect(high.outcome).toBe(c.outcome);
    expect(low.delayMs).toBe(c.min);
    expect(high.delayMs).toBeGreaterThanOrEqual(c.max - 1);
    expect(high.delayMs).toBeLessThanOrEqual(c.max);
    const mid = simulateGateway(card(c.last4), () => 0.5).delayMs;
    expect(mid).toBeGreaterThan(c.min);
    expect(mid).toBeLessThan(c.max);
  });
});

describe('STATUS_LABEL', () => {
  it('traduz os cinco status', () => {
    expect(STATUS_LABEL).toEqual({
      pending: 'pendente',
      confirmed: 'confirmado',
      declined: 'recusado',
      cancelled: 'cancelado',
      refunded: 'estornado',
    });
  });
});

describe('settleDueTickets', () => {
  let pool: Pool;
  const NOW = new Date('2026-12-16T12:00:00-03:00');
  const at = (ms: number) => new Date(NOW.getTime() + ms);

  beforeAll(async () => {
    pool = await testPool();
    await seed(pool);
    await pool.query(
      `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents, published_at)
       SELECT 'evt_s', id, 'Show', '2030-01-01T20:00:00-03:00', 'Bar', 10, 10000, now()
         FROM users WHERE email = 'org-a@catraca.test'`,
    );
  });
  beforeEach(async () => {
    await pool.query('DELETE FROM tickets');
  });
  afterAll(() => pool?.end());

  let n = 0;
  async function add(status: string, outcome: 'approved' | 'declined', dueAt: Date) {
    const id = newId('tkt');
    await pool.query(
      `INSERT INTO tickets (id, code, event_id, buyer_email, price_cents, status, gateway_outcome, gateway_due_at)
       VALUES ($1, $2, 'evt_s', 'x@example.com', 10000, $3, $4, $5)`,
      [id, `T${String(++n).padStart(7, '0')}`, status, outcome, dueAt],
    );
    return id;
  }
  const statusOf = async (id: string) =>
    (await pool.query('SELECT status FROM tickets WHERE id = $1', [id])).rows[0].status;

  it('aprovado vencido vira confirmed e recusado vencido vira declined', async () => {
    const ok = await add('pending', 'approved', at(-1));
    const no = await add('pending', 'declined', NOW);

    expect(await settleDueTickets(pool, NOW)).toBe(2);

    expect(await statusOf(ok)).toBe('confirmed');
    expect(await statusOf(no)).toBe('declined');
  });

  it('ainda não vencido continua pending', async () => {
    const id = await add('pending', 'approved', at(1));

    expect(await settleDueTickets(pool, NOW)).toBe(0);

    expect(await statusOf(id)).toBe('pending');
  });

  it('nunca altera ingresso que não está pendente', async () => {
    const ids: string[] = [];
    for (const status of ['confirmed', 'declined', 'cancelled', 'refunded']) {
      ids.push(await add(status, 'approved', at(-5000)));
      ids.push(await add(status, 'declined', at(-5000)));
    }

    expect(await settleDueTickets(pool, NOW)).toBe(0);

    const { rows } = await pool.query('SELECT status FROM tickets ORDER BY created_at, id');
    expect(rows.map((r) => r.status).sort()).toEqual(
      ['confirmed', 'declined', 'cancelled', 'refunded'].flatMap((s) => [s, s]).sort(),
    );
    expect(ids).toHaveLength(8);
  });

  it('gatewayTick, o que o servidor chama a cada 500 ms, resolve os vencidos', async () => {
    const id = await add('pending', 'declined', at(-1));
    await gatewayTick(pool, NOW);
    expect(await statusOf(id)).toBe('declined');
  });

  it('rodar duas vezes não muda nada na segunda', async () => {
    await add('pending', 'approved', at(-1));
    expect(await settleDueTickets(pool, NOW)).toBe(1);
    expect(await settleDueTickets(pool, NOW)).toBe(0);
  });

  it('vale para ingresso criado antes de um reinício (novo pool, mesmo banco)', async () => {
    const id = await add('pending', 'approved', at(-1));
    const { createPool } = await import('../../src/db/pool.js');
    const fresh = createPool(process.env.DATABASE_URL!);
    try {
      expect(await settleDueTickets(fresh, NOW)).toBe(1);
    } finally {
      await fresh.end();
    }
    expect(await statusOf(id)).toBe('confirmed');
  });
});
