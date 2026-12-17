import type { Db } from '../events/service.js';

export type GatewayOutcome = 'approved' | 'declined';

const FAST_MS = [2000, 4000] as const;
const SLOW_MS = [31000, 39000] as const;

/**
 * Gateway simulado, decidido pelos 4 últimos dígitos do cartão.
 * Aprovam: 0001 e 0003. Lentos (31 a 39 s): 0003 e 0004. O resto é rápido (2 a 4 s) e recusado.
 */
export function simulateGateway(
  cardNumber: string,
  random: () => number,
): { outcome: GatewayOutcome; delayMs: number } {
  const last4 = cardNumber.slice(-4);
  const outcome = last4 === '0001' || last4 === '0003' ? 'approved' : 'declined';
  const [min, max] = last4 === '0003' || last4 === '0004' ? SLOW_MS : FAST_MS;
  return { outcome, delayMs: min + Math.floor(random() * (max - min)) };
}

/**
 * Resolve os ingressos pendentes cujo horário do gateway venceu, em um único UPDATE.
 * Só toca `pending`: cancelado, estornado ou já resolvido nunca é revertido. Devolve quantos mudaram.
 */
export async function settleDueTickets(db: Db, now: Date): Promise<number> {
  const res = await db.query(
    `UPDATE tickets
        SET status = CASE gateway_outcome WHEN 'approved' THEN 'confirmed' ELSE 'declined' END
      WHERE status = 'pending' AND gateway_due_at <= $1`,
    [now],
  );
  return res.rowCount ?? 0;
}
