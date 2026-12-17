import type { Pool } from 'pg';

/**
 * Processador do gateway: `server.ts` chama a cada 500 ms.
 * F03: resolver aqui os ingressos pendentes vencidos (`settleDueTickets`).
 */
export async function gatewayTick(_pool: Pool, _now: Date): Promise<void> {}
