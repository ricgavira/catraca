import type { Pool } from 'pg';
import { settleDueTickets } from './gateway.js';

/** Processador do gateway: `server.ts` chama a cada 500 ms. */
export async function gatewayTick(pool: Pool, now: Date): Promise<void> {
  await settleDueTickets(pool, now);
}
