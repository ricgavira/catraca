import { availableSeats, type Db, type EventRow } from '../events/service.js';

export interface Dashboard {
  confirmed: number;
  pending: number;
  checkIns: number;
  availableSeats: number;
  revenueCents: number;
  refunded: number;
}

type Row = EventRow & {
  confirmed: number;
  pending: number;
  check_ins: number;
  revenue: number;
  refunded: number;
};

/**
 * Os seis números do painel (R12), calculados a cada chamada por uma única consulta agregada
 * sobre os ingressos do evento; nenhum contador é guardado. O evento e os ingressos são lidos no
 * mesmo comando, então as vagas e os demais números vêm do mesmo instante.
 *
 * - confirmados: `confirmed`, inclusive os que já entraram;
 * - check-ins: `confirmed` com `checked_in_at` (um estornado que entrou antes não conta);
 * - receita: soma do preço gravado em cada ingresso confirmado (não o preço atual do evento);
 * - vagas: `availableSeats` da F02 (pendentes + confirmados ocupam; cancelado dá 0).
 */
export async function eventDashboard(db: Db, eventId: string): Promise<Dashboard> {
  const { rows } = await db.query<Row>(
    `SELECT e.id, e.organizer_id, e.name, e.starts_at, e.venue, e.capacity, e.price_cents,
            e.published_at, e.cancelled_at,
            count(t.id) FILTER (WHERE t.status = 'confirmed')::int AS confirmed,
            count(t.id) FILTER (WHERE t.status = 'pending')::int AS pending,
            count(t.id) FILTER (WHERE t.status = 'confirmed' AND t.checked_in_at IS NOT NULL)::int AS check_ins,
            COALESCE(sum(t.price_cents) FILTER (WHERE t.status = 'confirmed'), 0)::int AS revenue,
            count(t.id) FILTER (WHERE t.status = 'refunded')::int AS refunded
       FROM events e
       LEFT JOIN tickets t ON t.event_id = e.id
      WHERE e.id = $1
      GROUP BY e.id`,
    [eventId],
  );
  const row = rows[0];
  if (!row) {
    return { confirmed: 0, pending: 0, checkIns: 0, availableSeats: 0, revenueCents: 0, refunded: 0 };
  }
  return {
    confirmed: row.confirmed,
    pending: row.pending,
    checkIns: row.check_ins,
    availableSeats: availableSeats(row, row.confirmed + row.pending),
    revenueCents: row.revenue,
    refunded: row.refunded,
  };
}
