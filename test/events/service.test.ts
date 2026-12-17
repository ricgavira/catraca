import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../../src/db/id.js';
import { seed } from '../../src/db/seed.js';
import { tx } from '../../src/db/tx.js';
import {
  availableSeats,
  createEvent,
  getOwnedEvent,
  listOnSale,
  listOwned,
  lockEvent,
  occupiedSeats,
  publishEvent,
  updateEvent,
} from '../../src/events/service.js';
import { testPool } from '../helpers.js';

let pool: Pool;
let orgA: string;
let orgB: string;
const NOW = new Date('2026-12-16T12:00:00-03:00');
const values = {
  name: 'Show',
  startsAt: new Date('2030-01-15T20:00:00-03:00'),
  venue: 'Bar',
  capacity: 5,
  priceCents: 10000,
};

beforeAll(async () => {
  pool = await testPool();
  await seed(pool);
  const id = async (email: string) =>
    (await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0]!.id;
  orgA = await id('org-a@catraca.test');
  orgB = await id('org-b@catraca.test');
});
beforeEach(async () => {
  await pool.query('DELETE FROM tickets; DELETE FROM events');
});
afterAll(() => pool?.end());

async function addTicket(eventId: string, status: string) {
  await pool.query(
    `INSERT INTO tickets (id, code, event_id, buyer_email, price_cents, status, gateway_outcome, gateway_due_at)
     VALUES ($1, $2, $3, 'x@example.com', 10000, $4, 'approved', now())`,
    [newId('tkt'), newId('c').slice(2, 10).toUpperCase().replace(/[^A-Z0-9]/g, 'X'), eventId, status],
  );
}

describe('criar e consultar', () => {
  it('cria rascunho do organizador e só ele o enxerga', async () => {
    const ev = await createEvent(pool, orgA, values);

    expect(ev).toMatchObject({
      organizer_id: orgA,
      name: 'Show',
      capacity: 5,
      price_cents: 10000,
      published_at: null,
      cancelled_at: null,
    });
    expect(ev.starts_at.toISOString()).toBe('2030-01-15T23:00:00.000Z');
    expect((await getOwnedEvent(pool, orgA, ev.id))?.id).toBe(ev.id);
    expect(await getOwnedEvent(pool, orgB, ev.id)).toBeNull();
    expect(await getOwnedEvent(pool, orgA, 'nao-existe')).toBeNull();
    expect((await listOwned(pool, orgA)).map((e) => e.id)).toEqual([ev.id]);
    expect(await listOwned(pool, orgB)).toEqual([]);
  });

  it('listOwned traz as vagas disponíveis de cada evento', async () => {
    const ev = await createEvent(pool, orgA, values);
    await addTicket(ev.id, 'confirmed');

    expect((await listOwned(pool, orgA))[0]).toMatchObject({ id: ev.id, availableSeats: 4 });
  });
});

describe('lockEvent, occupiedSeats e availableSeats', () => {
  it('ocupadas são pendentes mais confirmados', async () => {
    const ev = await createEvent(pool, orgA, values);
    for (const s of ['pending', 'confirmed', 'confirmed', 'declined', 'cancelled', 'refunded']) {
      await addTicket(ev.id, s);
    }

    expect(await occupiedSeats(pool, ev.id)).toBe(3);
    expect(availableSeats(ev, 3)).toBe(2);
  });

  it('disponíveis: lotação menos ocupadas, nunca negativo; cancelado dá 0', async () => {
    const ev = await createEvent(pool, orgA, values);

    expect(availableSeats(ev, 0)).toBe(5);
    expect(availableSeats(ev, 5)).toBe(0);
    expect(availableSeats(ev, 9)).toBe(0);
    expect(availableSeats({ ...ev, cancelled_at: NOW }, 0)).toBe(0);
  });

  it('lockEvent devolve o evento ou nulo, e segura a linha até o fim da transação', async () => {
    const ev = await createEvent(pool, orgA, values);
    expect(await tx(pool, (c) => lockEvent(c, 'nao-existe'))).toBeNull();

    let secondDone = false;
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const first = tx(pool, async (c) => {
      expect((await lockEvent(c, ev.id))?.id).toBe(ev.id);
      await hold;
    });
    await new Promise((r) => setTimeout(r, 50));
    const second = tx(pool, (c) => lockEvent(c, ev.id)).then(() => (secondDone = true));
    await new Promise((r) => setTimeout(r, 150));

    expect(secondDone).toBe(false);
    release();
    await first;
    await second;
    expect(secondDone).toBe(true);
  });
});

describe('listOnSale', () => {
  it('rascunho não aparece e publicado aparece', async () => {
    const draft = await createEvent(pool, orgA, { ...values, name: 'Rascunho' });
    const pub = await createEvent(pool, orgA, { ...values, name: 'Publicado' });
    await publishEvent(pool, orgA, pub.id, NOW);

    const list = await listOnSale(pool);

    expect(list.map((e) => e.id)).toEqual([pub.id]);
    expect(list.map((e) => e.id)).not.toContain(draft.id);
    expect(list[0]).toMatchObject({ name: 'Publicado', availableSeats: 5 });
  });

  it('cancelado sai da lista; esgotado fica com 0 vaga; ordena por data', async () => {
    const late = await createEvent(pool, orgA, { ...values, name: 'B', startsAt: new Date('2031-01-01T20:00:00-03:00') });
    const soon = await createEvent(pool, orgB, { ...values, name: 'A', capacity: 1 });
    const gone = await createEvent(pool, orgA, { ...values, name: 'C' });
    for (const e of [late, soon, gone]) await publishEvent(pool, e.organizer_id, e.id, NOW);
    await addTicket(soon.id, 'pending');
    await pool.query('UPDATE events SET cancelled_at = now() WHERE id = $1', [gone.id]);

    const list = await listOnSale(pool);

    expect(list.map((e) => [e.name, e.availableSeats])).toEqual([
      ['A', 0],
      ['B', 5],
    ]);
  });
});

describe('publicar', () => {
  it('publica uma vez e mantém a data original', async () => {
    const ev = await createEvent(pool, orgA, values);

    expect(await publishEvent(pool, orgA, ev.id, NOW)).toBe('ok');
    const first = (await getOwnedEvent(pool, orgA, ev.id))!.published_at;
    expect(first?.toISOString()).toBe(NOW.toISOString());
    expect(await publishEvent(pool, orgA, ev.id, new Date(NOW.getTime() + 1000))).toBe('ok');
    expect((await getOwnedEvent(pool, orgA, ev.id))!.published_at).toEqual(first);
  });

  it('não publica evento alheio, inexistente ou cancelado', async () => {
    const ev = await createEvent(pool, orgA, values);

    expect(await publishEvent(pool, orgB, ev.id, NOW)).toBe('not_found');
    expect(await publishEvent(pool, orgA, 'nao-existe', NOW)).toBe('not_found');
    await pool.query('UPDATE events SET cancelled_at = now() WHERE id = $1', [ev.id]);
    expect(await publishEvent(pool, orgA, ev.id, NOW)).toBe('cancelled');
    expect((await getOwnedEvent(pool, orgA, ev.id))!.published_at).toBeNull();
  });
});

describe('editar', () => {
  it('lotação abaixo das ocupadas é rejeitada e aumento é aceito', async () => {
    const ev = await createEvent(pool, orgA, values);
    await addTicket(ev.id, 'pending');
    await addTicket(ev.id, 'confirmed');
    await addTicket(ev.id, 'declined');

    expect(await updateEvent(pool, orgA, ev.id, { ...values, capacity: 1 })).toEqual({
      status: 'capacity_below_occupied',
      occupied: 2,
    });
    expect((await getOwnedEvent(pool, orgA, ev.id))!.capacity).toBe(5);

    expect(await updateEvent(pool, orgA, ev.id, { ...values, capacity: 2 })).toMatchObject({ status: 'ok' });
    expect(await updateEvent(pool, orgA, ev.id, { ...values, capacity: 50 })).toMatchObject({ status: 'ok' });
    expect((await getOwnedEvent(pool, orgA, ev.id))!.capacity).toBe(50);
  });

  it('muda os cinco campos e o preço só vale daqui para frente', async () => {
    const ev = await createEvent(pool, orgA, values);
    await addTicket(ev.id, 'confirmed');

    const res = await updateEvent(pool, orgA, ev.id, {
      name: 'Novo',
      startsAt: new Date('2031-05-05T19:00:00-03:00'),
      venue: 'Teatro',
      capacity: 9,
      priceCents: 15000,
    });

    expect(res.status).toBe('ok');
    expect(await getOwnedEvent(pool, orgA, ev.id)).toMatchObject({
      name: 'Novo',
      venue: 'Teatro',
      capacity: 9,
      price_cents: 15000,
    });
    const { rows } = await pool.query('SELECT price_cents FROM tickets WHERE event_id = $1', [ev.id]);
    expect(rows).toEqual([{ price_cents: 10000 }]);
  });

  it('evento alheio ou inexistente dá not_found e não muda nada', async () => {
    const ev = await createEvent(pool, orgA, values);

    expect(await updateEvent(pool, orgB, ev.id, { ...values, name: 'Invadido' })).toEqual({ status: 'not_found' });
    expect(await updateEvent(pool, orgA, 'nao-existe', values)).toEqual({ status: 'not_found' });
    expect((await getOwnedEvent(pool, orgA, ev.id))!.name).toBe('Show');
  });

  it('evento cancelado não edita', async () => {
    const ev = await createEvent(pool, orgA, values);
    await pool.query('UPDATE events SET cancelled_at = now() WHERE id = $1', [ev.id]);

    expect(await updateEvent(pool, orgA, ev.id, { ...values, name: 'Novo' })).toEqual({ status: 'cancelled' });
    expect((await getOwnedEvent(pool, orgA, ev.id))!.name).toBe('Show');
  });

  it('usa a trava do evento antes de contar: não corta lotação sob compra em andamento', async () => {
    const ev = await createEvent(pool, orgA, { ...values, capacity: 3 });
    await addTicket(ev.id, 'confirmed');
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    // Compra em andamento: segura a trava, insere a 2ª vaga e só então confirma.
    const buying = tx(pool, async (c) => {
      await lockEvent(c, ev.id);
      await hold;
      await c.query(
        `INSERT INTO tickets (id, code, event_id, buyer_email, price_cents, status, gateway_outcome, gateway_due_at)
         VALUES ('tkt_lock', 'LOCK0001', $1, 'x@example.com', 10000, 'pending', 'approved', now())`,
        [ev.id],
      );
    });
    await new Promise((r) => setTimeout(r, 50));
    const editing = updateEvent(pool, orgA, ev.id, { ...values, capacity: 1 });
    await new Promise((r) => setTimeout(r, 100));
    release();
    await buying;

    // Sem a trava, a edição contaria 1 ocupada e aceitaria lotação 1 com 2 vagas já vendidas.
    expect(await editing).toEqual({ status: 'capacity_below_occupied', occupied: 2 });
    expect((await getOwnedEvent(pool, orgA, ev.id))!.capacity).toBe(3);
  });
});
