import type { Pool, PoolClient } from 'pg';
import { newId } from '../db/id.js';
import { tx } from '../db/tx.js';
import type { EventValues } from './validate.js';

/** Linha de `events`, com os nomes das colunas. */
export interface EventRow {
  id: string;
  organizer_id: string;
  name: string;
  starts_at: Date;
  venue: string;
  capacity: number;
  price_cents: number;
  published_at: Date | null;
  cancelled_at: Date | null;
}

/** Pool ou cliente de uma transação. */
export type Db = Pick<Pool | PoolClient, 'query'>;

export type EventWithSeats = EventRow & { availableSeats: number };

const COLUMNS = `e.id, e.organizer_id, e.name, e.starts_at, e.venue, e.capacity, e.price_cents,
                 e.published_at, e.cancelled_at`;

// Ocupadas = pendentes + confirmados, sempre contadas dos ingressos.
const OCCUPIED = `(SELECT count(*)::int FROM tickets t
                    WHERE t.event_id = e.id AND t.status IN ('pending', 'confirmed'))`;

/** Lê o evento e trava a linha até o fim da transação (`FOR UPDATE`). */
export async function lockEvent(c: PoolClient, eventId: string): Promise<EventRow | null> {
  const { rows } = await c.query<EventRow>(
    `SELECT ${COLUMNS} FROM events e WHERE e.id = $1 FOR UPDATE`,
    [eventId],
  );
  return rows[0] ?? null;
}

/** Vagas ocupadas: ingressos pendentes e confirmados. */
export async function occupiedSeats(db: Db, eventId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM tickets
      WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
    [eventId],
  );
  return rows[0]!.n;
}

/** Lotação menos ocupadas, nunca negativo; evento cancelado não tem vaga. */
export function availableSeats(event: EventRow, occupied: number): number {
  if (event.cancelled_at) return 0;
  return Math.max(0, event.capacity - occupied);
}

type WithOccupied = EventRow & { occupied: number };

function withSeats({ occupied, ...event }: WithOccupied): EventWithSeats {
  return { ...event, availableSeats: availableSeats(event, occupied) };
}

/** Publicados e não cancelados, por data de início. Esgotado continua na lista, com 0 vaga. */
export async function listOnSale(db: Db): Promise<EventWithSeats[]> {
  const { rows } = await db.query<WithOccupied>(
    `SELECT ${COLUMNS}, ${OCCUPIED} AS occupied
       FROM events e
      WHERE e.published_at IS NOT NULL AND e.cancelled_at IS NULL
      ORDER BY e.starts_at, e.id`,
  );
  return rows.map(withSeats);
}

/** Eventos do organizador em qualquer estado, por data de início. */
export async function listOwned(db: Db, organizerId: string): Promise<EventWithSeats[]> {
  const { rows } = await db.query<WithOccupied>(
    `SELECT ${COLUMNS}, ${OCCUPIED} AS occupied
       FROM events e WHERE e.organizer_id = $1
      ORDER BY e.starts_at, e.id`,
    [organizerId],
  );
  return rows.map(withSeats);
}

/** O evento, só se for do organizador; evento alheio e inexistente são indistinguíveis. */
export async function getOwnedEvent(
  db: Db,
  organizerId: string,
  eventId: string,
): Promise<EventRow | null> {
  const { rows } = await db.query<EventRow>(
    `SELECT ${COLUMNS} FROM events e WHERE e.id = $1 AND e.organizer_id = $2`,
    [eventId, organizerId],
  );
  return rows[0] ?? null;
}

/** Cria o evento como rascunho. */
export async function createEvent(
  db: Db,
  organizerId: string,
  v: EventValues,
): Promise<EventRow> {
  const { rows } = await db.query<EventRow>(
    `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, organizer_id, name, starts_at, venue, capacity, price_cents, published_at, cancelled_at`,
    [newId('evt'), organizerId, v.name, v.startsAt, v.venue, v.capacity, v.priceCents],
  );
  return rows[0]!;
}

export type UpdateResult =
  | { status: 'ok'; event: EventRow }
  | { status: 'not_found' }
  | { status: 'cancelled' }
  | { status: 'capacity_below_occupied'; occupied: number };

/**
 * Edita o evento. A trava vem antes da contagem, para que uma compra em andamento termine
 * (e conte) antes de a lotação ser comparada. Evento cancelado não edita.
 */
export async function updateEvent(
  pool: Pool,
  organizerId: string,
  eventId: string,
  v: EventValues,
): Promise<UpdateResult> {
  return tx(pool, async (c) => {
    const event = await lockEvent(c, eventId);
    if (!event || event.organizer_id !== organizerId) return { status: 'not_found' };
    if (event.cancelled_at) return { status: 'cancelled' };
    const occupied = await occupiedSeats(c, eventId);
    if (v.capacity < occupied) return { status: 'capacity_below_occupied', occupied };
    const { rows } = await c.query<EventRow>(
      `UPDATE events
          SET name = $2, starts_at = $3, venue = $4, capacity = $5, price_cents = $6
        WHERE id = $1
    RETURNING id, organizer_id, name, starts_at, venue, capacity, price_cents, published_at, cancelled_at`,
      [eventId, v.name, v.startsAt, v.venue, v.capacity, v.priceCents],
    );
    return { status: 'ok', event: rows[0]! };
  });
}

export type PublishResult = 'ok' | 'not_found' | 'cancelled';

/** Publica o evento (idempotente: mantém a primeira data). Evento cancelado não publica. */
export async function publishEvent(
  pool: Pool,
  organizerId: string,
  eventId: string,
  now: Date,
): Promise<PublishResult> {
  return tx(pool, async (c) => {
    const event = await lockEvent(c, eventId);
    if (!event || event.organizer_id !== organizerId) return 'not_found';
    if (event.cancelled_at) return 'cancelled';
    await c.query('UPDATE events SET published_at = COALESCE(published_at, $2) WHERE id = $1', [
      eventId,
      now,
    ]);
    return 'ok';
  });
}
