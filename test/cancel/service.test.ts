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
  opts: { outcome?: string; dueInMs?: number; staggerMs?: number } = {},
): Promise<void> {
  const base = seq;
  seq += count;
  await pool.query(
    `INSERT INTO tickets (id, code, event_id, buyer_email, price_cents, status, gateway_outcome, gateway_due_at)
     SELECT 'tkt_' || (${base} + g), upper(lpad(to_hex(${base} + g), 8, '0')), $1, 'a@b.co', 10000, $2, $3,
            $4::timestamptz + (($5::int + g * $7::int) || ' milliseconds')::interval
       FROM generate_series(1, $6) g`,
    [eventId, status, opts.outcome ?? 'approved', NOW, opts.dueInMs ?? 3000, count, opts.staggerMs ?? 0],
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

/** Pool que falha as primeiras `failures` travas de ingressos com `code` e conta as tentativas. */
function flakyPool(failures: number, code: string) {
  let left = failures;
  let attempts = 0;
  const wrapped = {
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
  } as unknown as Pool;
  return { pool: wrapped, attempts: () => attempts };
}

/** Pool que só conta quantas vezes o cancelamento tentou travar os ingressos. */
const countingPool = () => flakyPool(0, '');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('retry em deadlock (simulado)', () => {
  it('repete a transação até 3 vezes em 40P01 ou 40001 e depois desiste, devolvendo as conexões', async () => {
    const id = await newEvent();
    await addTickets(id, 5, 'pending');
    const twice = flakyPool(2, '40P01');
    expect(await cancelEvent(twice.pool, organizer, id, NOW)).toBe('ok');
    expect(twice.attempts()).toBe(3);
    expect(await statusCounts(id)).toEqual({ cancelled: 5 });

    const id2 = await newEvent();
    await addTickets(id2, 2, 'pending');
    expect(await cancelEvent(flakyPool(1, '40001').pool, organizer, id2, NOW)).toBe('ok');

    const id3 = await newEvent();
    await addTickets(id3, 2, 'pending');
    const always = flakyPool(99, '40P01');
    await expect(cancelEvent(always.pool, organizer, id3, NOW)).rejects.toMatchObject({ code: '40P01' });
    expect(always.attempts()).toBe(3);
    expect(await cancelledAt(id3)).toBeNull();
    expect(await statusCounts(id3)).toEqual({ pending: 2 });
    expect(pool.idleCount).toBe(pool.totalCount); // nenhuma conexão ficou presa

    const id4 = await newEvent();
    await addTickets(id4, 1, 'pending');
    const other = flakyPool(1, '23505');
    await expect(cancelEvent(other.pool, organizer, id4, NOW)).rejects.toMatchObject({ code: '23505' });
    expect(other.attempts()).toBe(1);
    expect(pool.idleCount).toBe(pool.totalCount);
  });
});

describe('deadlock real entre o cancelamento e outra transação', () => {
  /**
   * A (cliente cru) trava o ingresso de maior id. O cancelamento trava os menores e bloqueia no
   * de A; então A pede um ingresso de menor id: ciclo, Postgres aborta um dos dois (40P01).
   * `aTimeout` faz o detector de A disparar antes (A vítima) ou depois (cancelamento vítima).
   */
  async function deadlockWith(aTimeout: string) {
    const id = await newEvent();
    await addTickets(id, 5, 'pending');
    await addTickets(id, 2, 'confirmed');
    const ids = (await pool.query<{ id: string }>('SELECT id FROM tickets WHERE event_id = $1 ORDER BY id', [id]))
      .rows.map((r) => r.id);
    const low = ids[0]!;
    const high = ids[ids.length - 1]!;

    const a = await pool.connect();
    await a.query('BEGIN');
    await a.query(`SET LOCAL deadlock_timeout = '${aTimeout}'`);
    await a.query('UPDATE tickets SET status = status WHERE id = $1', [high]);

    const counting = countingPool();
    const cancelP = cancelEvent(counting.pool, organizer, id, new Date(NOW.getTime() + 1000));
    // Espera o cancelamento bloquear na linha de A (já segurando as de menor id).
    for (let i = 0; i < 200; i++) {
      const { rows } = await pool.query(
        `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%ORDER BY id%FOR UPDATE%'`,
      );
      if (rows.length > 0) break;
      await sleep(10);
    }
    const aErr = await a.query('UPDATE tickets SET status = status WHERE id = $1', [low]).then(
      () => null,
      (e: { code?: string }) => e,
    );
    await a.query('ROLLBACK'); // solta a linha de A, para o cancelamento (ou o seu retry) seguir
    a.release();
    const result = await cancelP;
    return { id, result, aErr, attempts: counting.attempts() };
  }

  it('A vítima do deadlock: o cancelamento termina ok sem repetir', async () => {
    const { id, result, aErr, attempts } = await deadlockWith('100ms');

    expect(aErr).toMatchObject({ code: '40P01' });
    expect(attempts).toBe(1);
    expect(result).toBe('ok');
    expect(await statusCounts(id)).toEqual({ cancelled: 5, refunded: 2 });
  });

  it('o cancelamento é a vítima: o retry termina ok', async () => {
    const { id, result, aErr, attempts } = await deadlockWith('10s');

    expect(aErr).toBeNull();
    expect(attempts).toBe(2);
    expect(result).toBe('ok');
    expect(await statusCounts(id)).toEqual({ cancelled: 5, refunded: 2 });
  });
});

describe('cancelamento concorrente com settleDueTickets', () => {
  it('não deixa confirmed nem pending, e a corrida acontece de verdade', async () => {
    const rounds = 8;
    let racedRounds = 0;
    for (let round = 0; round < rounds; round++) {
      const target = await newEvent({ capacity: 1000 });
      const bystander = await newEvent({ capacity: 1000 });
      // Vencimentos escalonados (10 ms entre ingressos): o processador vai confirmando aos poucos.
      await addTickets(target, 300, 'pending', { dueInMs: 0, staggerMs: 10 });
      await addTickets(bystander, 300, 'pending', { dueInMs: 0, staggerMs: 10 });

      let stop = false;
      let iterations = 0;
      const settleErrors: { code?: string }[] = [];
      const settler = async () => {
        // O "agora" avança 5 ms por iteração: o processador segue trabalhando durante o cancelamento.
        while (!stop) {
          try {
            await settleDueTickets(pool, new Date(NOW.getTime() + iterations * 5));
          } catch (err) {
            settleErrors.push(err as { code?: string }); // como `every`: erro do tick é registrado e segue
          }
          iterations++;
          await new Promise((r) => setImmediate(r));
        }
      };
      const running = settler();
      while (iterations < 20 + round * 10) await new Promise((r) => setImmediate(r));
      const result = await cancelEvent(pool, organizer, target, new Date(NOW.getTime() + 60000));
      stop = true;
      await running;

      expect(result).toBe('ok');
      // Se o processador perdeu um deadlock, só pode ter sido por deadlock/serialização.
      expect(settleErrors.filter((e) => e.code !== '40P01' && e.code !== '40001')).toEqual([]);
      const counts = await statusCounts(target);
      expect(counts.confirmed ?? 0).toBe(0);
      expect(counts.pending ?? 0).toBe(0);
      expect((counts.refunded ?? 0) + (counts.cancelled ?? 0)).toBe(300);
      if ((counts.refunded ?? 0) > 0 && (counts.cancelled ?? 0) > 0) racedRounds++;
      // Nada que o gateway resolveu depois do cancelamento: o outro evento só tem confirmados.
      expect((await statusCounts(bystander)).declined ?? 0).toBe(0);
    }
    // Prova de que a corrida existiu: ingressos já confirmados pelo processador e outros ainda
    // pendentes no momento do cancelamento, na mesma rodada.
    expect(racedRounds).toBeGreaterThanOrEqual(1);
  }, 60000);
});
