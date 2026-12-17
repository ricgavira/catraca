import { buildApp } from './app.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { seed } from './db/seed.js';
import { every } from './every.js';
import { gatewayTick } from './tickets/tick.js';

const { DATABASE_URL, PARTNER_API_KEY, GATEWAY_DELAY_SCALE } = process.env;
if (!DATABASE_URL) throw new Error('Defina DATABASE_URL');

const pool = createPool(DATABASE_URL);
await migrate(pool);
await seed(pool);

const app = buildApp({
  pool,
  now: () => new Date(),
  random: Math.random,
  delayScale: Number(GATEWAY_DELAY_SCALE ?? 1),
  partnerKey: PARTNER_API_KEY ?? 'catraca-partner-dev-key',
  logger: true,
});
await app.listen({ host: '0.0.0.0', port: 3000 });

const stopGateway = every(
  500,
  () => gatewayTick(pool, new Date()),
  (err) => app.log.error(err, 'falha no processador do gateway'),
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    stopGateway();
    await app.close();
    await pool.end();
  });
}
