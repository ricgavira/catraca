import type { Pool, PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cancelEvent } from '../../src/cancel/service.js';
import { seed } from '../../src/db/seed.js';
import { createEvent, publishEvent } from '../../src/events/service.js';
import { settleDueTickets } from '../../src/tickets/gateway.js';
import { testPool } from '../helpers.js';

let pool: Pool;
let organizer: string;
let otherOrganizer: string;
const NOW = new Date('2026-12-16T12:00:00-03:00');
let seq = 0;

beforeAll(async () => {
  pool = await testPool();
  await seed(pool);
  organizer = (await pool.query("SELECT id FROM users WHERE email = 'org-a@catraca.test'")).rows[0].id;
  otherOrganizer = (await pool.query("SELECT id FROM users WHERE email = 'org-b@catraca.test'")).rows[0].id;
});
beforeEach(async () => {
  await pool.query('DELETE FROM tickets; DELETE FROM events');
});
afterAll(() => pool?.end());

async function newEvent(opts: { publish?: boolean; capacity?: number } = {}): Promise<string> {
  const event = await createEvent(pool, organizer, {
    name: 'Show do Bar',
    startsAt: new Date('2030-01-15T20:00:00-03:00'),
    venue: 'Bar do Zé',
    capacity: opts.capacity ?? 10,
    priceCents: 10000,
  });
  if (opts.publish !== false) await publishEvent(pool, organizer, event.id, NOW);
  return event.id;
}

/** Insere `count` ingressos no estado dado; `dueInMs` é relativo a NOW. */
async function addTickets(
  eventId: string,
  count: number,
  status: string,
  opts: { outcome?: string; dueInMs?: number } = {},
): Promise<void> {
  const base = seq;
  seq += count;
  await pool.query(
    `INSERT INTO tickets (id, code, event_id, buyer_email, price_cents, status, gateway_outcome, gateway_due_at)
     SELECT 'tkt_' || (${base} + g), upper(lpad(to_hex(${base} + g), 8, '0')), $1, 'a@b.co', 10000, $2, $3,
            $4::timestamptz + ($5 || ' milliseconds')::interval
       FROM generate_series(1, $6) g`,
    [eventId, status, opts.outcome ?? 'approved', NOW, String(opts.dueInMs ?? 3000), count],
  );
}

const statusCounts = async (eventId: string): Promise<Record<string, number>> => {
  const { rows } = await pool.query(
    'SELECT status, count(*)::int AS n FROM tickets WHERE event_id = $1 GROUP BY status',
    [eventId],
  );
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
};
const cancelledAt = async (eventId: string): Promise<Date | null> =>
  (await pool.query('SELECT cancelled_at FROM events WHERE id = $1', [eventId])).rows[0].cancelled_at;

describe('cancelEvent', () => {
  it('confirmados viram refunded e pendentes cancelled', async () => {
    const id = await newEvent();
    const other = await newEvent();
    await addTickets(id, 3, 'confirmed');
    await addTickets(id, 2, 'pending', { dueInMs: 35000 });
    await addTickets(id, 1, 'declined');
    await addTickets(other, 2, 'confirmed');

    const later = new Date(NOW.getTime() + 1000);
    expect(await cancelEvent(pool, organizer, id, later)).toBe('ok');

    expect(await statusCounts(id)).toEqual({ refunded: 3, cancelled: 2, declined: 1 });
    expect(await statusCounts(other)).toEqual({ confirmed: 2 });
    expect((await cancelledAt(id))?.getTime()).toBe(later.getTime());
    expect(await cancelledAt(other)).toBeNull();
  });

  it('check-in já feito não impede o estorno e o carimbo fica', async () => {
    const id = await newEvent();
    await addTickets(id, 1, 'confirmed');
    await pool.query('UPDATE tickets SET checked_in_at = $1 WHERE event_id = $2', [NOW, id]);

    await cancelEvent(pool, organizer, id, NOW);

    const { rows } = await pool.query('SELECT status, checked_in_at FROM tickets WHERE event_id = $1', [id]);
    expect(rows[0].status).toBe('refunded');
    expect(rows[0].checked_in_at).not.toBeNull();
  });

  it('rascunho não pode ser cancelado', async () => {
    const id = await newEvent({ publish: false });

    expect(await cancelEvent(pool, organizer, id, NOW)).toBe('not_published');
    expect(await cancelledAt(id)).toBeNull();
  });

  it('segunda chamada é already_cancelled e não muda nada', async () => {
    const id = await newEvent();
    await addTickets(id, 1, 'confirmed');
    await cancelEvent(pool, organizer, id, NOW);
    const first = await cancelledAt(id);

    expect(await cancelEvent(pool, organizer, id, new Date(NOW.getTime() + 60000))).toBe('already_cancelled');
    expect((await cancelledAt(id))?.getTime()).toBe(first?.getTime());
    expect(await statusCounts(id)).toEqual({ refunded: 1 });
  });

  it('evento de outro organizador ou inexistente é not_found e nada muda', async () => {
    const id = await newEvent();
    await addTickets(id, 2, 'confirmed');

    expect(await cancelEvent(pool, otherOrganizer, id, NOW)).toBe('not_found');
    expect(await cancelEvent(pool, organizer, 'evt_nao_existe', NOW)).toBe('not_found');
    expect(await cancelledAt(id)).toBeNull();
    expect(await statusCounts(id)).toEqual({ confirmed: 2 });
  });

  it('gateway vencido depois não altera status (cartão lento 0003 e rápido 0001)', async () => {
    const id = await newEvent();
    await addTickets(id, 1, 'pending', { outcome: 'approved', dueInMs: 35000 }); // 0003
    await addTickets(id, 1, 'pending', { outcome: 'approved', dueInMs: 3000 }); // 0001
    await addTickets(id, 1, 'pending', { outcome: 'declined', dueInMs: 35000 }); // 0004

    await cancelEvent(pool, organizer, id, new Date(NOW.getTime() + 1000));
    const after = await statusCounts(id);
    expect(after).toEqual({ cancelled: 3 });

    // O horário do gateway passa e o processador roda várias vezes.
    for (const ms of [5000, 45000, 120000]) {
      expect(await settleDueTickets(pool, new Date(NOW.getTime() + ms))).toBe(0);
    }
    expect(await statusCounts(id)).toEqual({ cancelled: 3 });
  });

  it('confirmado estornado continua estornado depois do processador', async () => {
    const id = await newEvent();
    await addTickets(id, 2, 'confirmed');
    await cancelEvent(pool, organizer, id, NOW);

    await settleDueTickets(pool, new Date(NOW.getTime() + 60000));

    expect(await statusCounts(id)).toEqual({ refunded: 2 });
  });
});

describe('cancelamento concorrente com settleDueTickets', () => {
  it('não deixa confirmed nem pending, sem erro (centenas de pendentes vencidos)', async () => {
    const rounds = 8;
    for (let round = 0; round < rounds; round++) {
      const target = await newEvent({ capacity: 1000 });
      const bystander = await newEvent({ capacity: 1000 });
      await addTickets(target, 300, 'pending', { dueInMs: -1000 });
      await addTickets(target, 100, 'confirmed');
      await addTickets(bystander, 300, 'pending', { dueInMs: -1000 });
      const later = new Date(NOW.getTime() + 60000);

      let stop = false;
      const settler = async () => {
        while (!stop) {
          await settleDueTickets(pool, later);
          await new Promise((r) => setImmediate(r));
        }
      };
      // Um só processador, como em produção (`every` não sobrepõe execuções).
      const settlers = [settler()];
      await new Promise((r) => setTimeout(r, round % 3)); // desloca o ponto de encontro
      const result = await cancelEvent(pool, organizer, target, later);
      stop = true;
      await Promise.all(settlers);

      expect(result).toBe('ok');
      const counts = await statusCounts(target);
      expect(counts.confirmed ?? 0).toBe(0);
      expect(counts.pending ?? 0).toBe(0);
      expect((counts.refunded ?? 0) + (counts.cancelled ?? 0) + (counts.declined ?? 0)).toBe(400);
      expect(counts.refunded).toBeGreaterThanOrEqual(100);
      // O outro evento segue o fluxo normal.
      expect((await statusCounts(bystander)).pending ?? 0).toBe(0);
    }
  }, 60000);

  it('repete a transação até 3 vezes em deadlock (40P01) ou 40001 e depois desiste', async () => {
    const id = await newEvent();
    await addTickets(id, 5, 'pending');

    const flaky = (failures: number, code: string) => {
      let left = failures;
      let attempts = 0;
      const proxy = {
        attempts: () => attempts,
        pool: {
          connect: async () => {
            const client = await pool.connect();
            return new Proxy(client, {
              get(target, prop) {
                if (prop === 'query') {
                  return (sql: unknown, ...rest: unknown[]) => {
                    if (typeof sql === 'string' && /FOR UPDATE/.test(sql) && /tickets/.test(sql)) {
                      attempts++;
                      if (left > 0) {
                        left--;
                        return Promise.reject(Object.assign(new Error('simulado'), { code }));
                      }
                    }
                    return (target.query as (...a: unknown[]) => unknown)(sql, ...rest);
                  };
                }
                const value = Reflect.get(target, prop) as unknown;
                return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
              },
            }) as PoolClient;
          },
        } as unknown as Pool,
      };
      return proxy;
    };

    const twice = flaky(2, '40P01');
    expect(await cancelEvent(twice.pool, organizer, id, NOW)).toBe('ok');
    expect(twice.attempts()).toBe(3);
    expect(await statusCounts(id)).toEqual({ cancelled: 5 });

    const id2 = await newEvent();
    await addTickets(id2, 2, 'pending');
    const serial = flaky(1, '40001');
    expect(await cancelEvent(serial.pool, organizer, id2, NOW)).toBe('ok');

    const id3 = await newEvent();
    await addTickets(id3, 2, 'pending');
    const always = flaky(99, '40P01');
    await expect(cancelEvent(always.pool, organizer, id3, NOW)).rejects.toMatchObject({ code: '40P01' });
    expect(always.attempts()).toBe(3);
    expect(await cancelledAt(id3)).toBeNull();
    expect(await statusCounts(id3)).toEqual({ pending: 2 });

    const other = flaky(1, '23505');
    const id4 = await newEvent();
    await addTickets(id4, 1, 'pending');
    await expect(cancelEvent(other.pool, organizer, id4, NOW)).rejects.toMatchObject({ code: '23505' });
    expect(other.attempts()).toBe(1);
  });
});
