import type { Pool } from 'pg';
import { tx } from '../db/tx.js';
import { lockEvent } from '../events/service.js';

export type CancelResult = 'ok' | 'not_found' | 'not_published' | 'already_cancelled';

const MAX_ATTEMPTS = 3;
// 40P01: deadlock_detected; 40001: serialization_failure.
const RETRYABLE = new Set(['40P01', '40001']);

const isRetryable = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && RETRYABLE.has((err as { code?: string }).code ?? '');

/**
 * Cancela um evento publicado (R11), sem volta: confirmados viram `refunded`, pendentes viram
 * `cancelled`. Tudo em uma transação, com a linha do evento travada (`lockEvent`).
 *
 * O processador do gateway (`settleDueTickets`) atualiza muitos ingressos em uma instrução; para
 * não cruzar a ordem de travamento com ele, as linhas dos ingressos do evento são travadas em
 * ordem de `id` antes de qualquer UPDATE, e a transação é repetida (até 3 vezes, com espera de 10 a 50 ms) se o Postgres
 * abortá-la por deadlock ou falha de serialização. Depois disso `settleDueTickets` só vê ingressos
 * que não são mais `pending`, então uma resposta tardia do gateway não muda nada.
 */
export async function cancelEvent(
  pool: Pool,
  organizerId: string,
  eventId: string,
  now: Date,
): Promise<CancelResult> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await tx(pool, async (c): Promise<CancelResult> => {
        const event = await lockEvent(c, eventId);
        if (!event || event.organizer_id !== organizerId) return 'not_found';
        if (event.cancelled_at) return 'already_cancelled';
        if (!event.published_at) return 'not_published';

        const { rows } = await c.query<{ id: string; status: string }>(
          `SELECT id, status FROM tickets
            WHERE event_id = $1 AND status IN ('pending', 'confirmed')
            ORDER BY id
              FOR UPDATE`,
          [eventId],
        );
        // As linhas estão travadas: o status lido é o definitivo (o gateway não as muda agora).
        const refund = rows.filter((t) => t.status === 'confirmed').map((t) => t.id);
        const cancel = rows.filter((t) => t.status === 'pending').map((t) => t.id);
        await c.query('UPDATE events SET cancelled_at = $2 WHERE id = $1', [eventId, now]);
        await c.query("UPDATE tickets SET status = 'refunded' WHERE id = ANY($1::text[])", [refund]);
        await c.query("UPDATE tickets SET status = 'cancelled' WHERE id = ANY($1::text[])", [cancel]);
        return 'ok';
      });
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS || !isRetryable(err)) throw err;
      // Jitter de 10 a 50 ms, para os dois lados do deadlock não repetirem em sincronia.
      await new Promise((r) => setTimeout(r, 10 + Math.random() * 40));
    }
  }
}
