import type { Pool } from 'pg';
import { getOwnedEvent } from '../events/service.js';

export const CHECKIN_MESSAGES = {
  invalid: 'Ingresso inválido para este evento',
  cancelled: 'Evento cancelado',
  unconfirmed: 'Ingresso não confirmado',
  used: 'Ingresso já utilizado',
  released: 'Entrada liberada',
} as const;

export type CheckInMessage = (typeof CHECKIN_MESSAGES)[keyof typeof CHECKIN_MESSAGES];

/** Código como o ingresso o guarda: sem espaços nas pontas e em maiúsculas. */
export const normalizeCode = (code: string): string => code.trim().toUpperCase();

const MAX_CODE_LENGTH = 64;

interface TicketState {
  id: string;
  status: string;
  checked_in_at: Date | null;
}

/**
 * Confere o código de um ingresso do evento e marca a entrada (R10).
 * Ordem: inválido, evento cancelado, não confirmado, já utilizado, entrada liberada.
 * Evento que não é do organizador não revela nada: responde como código inválido.
 */
export async function checkIn(
  pool: Pool,
  organizerId: string,
  eventId: string,
  code: string,
  now: Date,
): Promise<CheckInMessage> {
  const normalized = normalizeCode(code);
  // Antes do banco: o Postgres recusa o byte NUL e não há código tão longo.
  if (normalized === '' || normalized.length > MAX_CODE_LENGTH || normalized.includes('\0')) {
    return CHECKIN_MESSAGES.invalid;
  }
  const event = await getOwnedEvent(pool, organizerId, eventId);
  if (!event) return CHECKIN_MESSAGES.invalid;

  const find = async (): Promise<TicketState | undefined> =>
    (
      await pool.query<TicketState>(
        'SELECT id, status, checked_in_at FROM tickets WHERE code = $1 AND event_id = $2',
        [normalized, eventId],
      )
    ).rows[0];

  const ticket = await find();
  if (!ticket) return CHECKIN_MESSAGES.invalid;
  if (event.cancelled_at) return CHECKIN_MESSAGES.cancelled;
  if (ticket.status !== 'confirmed') return CHECKIN_MESSAGES.unconfirmed;
  if (ticket.checked_in_at) return CHECKIN_MESSAGES.used;

  // Atômico: sob concorrência, o banco deixa só um UPDATE casar com `checked_in_at IS NULL`.
  const { rowCount } = await pool.query(
    `UPDATE tickets SET checked_in_at = $2
      WHERE id = $1 AND status = 'confirmed' AND checked_in_at IS NULL
      RETURNING id`,
    [ticket.id, now],
  );
  if (rowCount === 1) return CHECKIN_MESSAGES.released;

  // Perdeu a corrida (ou o ingresso mudou de status): relê e diz o que vale agora.
  const current = await find();
  if (!current || current.status !== 'confirmed') return CHECKIN_MESSAGES.unconfirmed;
  return CHECKIN_MESSAGES.used;
}
