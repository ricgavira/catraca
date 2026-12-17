import type { Pool } from 'pg';
import { buildApp, type AppDeps } from '../src/app.js';
import { migrate } from '../src/db/migrate.js';
import { createPool } from '../src/db/pool.js';

const url = process.env.DATABASE_URL ?? '';

/** Pool sobre um banco de testes vazio e migrado. Apaga o esquema: exige nome `*_test`. */
export async function testPool(): Promise<Pool> {
  if (!url || !new URL(url).pathname.endsWith('_test')) {
    throw new Error('DATABASE_URL precisa apontar para um banco terminado em _test');
  }
  const pool = createPool(url);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate(pool);
  return pool;
}

export function testApp(pool: Pool, overrides: Partial<AppDeps> = {}) {
  return buildApp({
    pool,
    now: () => new Date(),
    random: Math.random,
    delayScale: 1,
    partnerKey: 'test-key',
    ...overrides,
  });
}
