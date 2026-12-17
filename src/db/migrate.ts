import { readdir, readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { tx } from './tx.js';

const directory = new URL('./migrations/', import.meta.url);

/** Aplica, em ordem, os arquivos .sql ainda não registrados em `schema_migrations`. */
export async function migrate(pool: Pool): Promise<void> {
  const files = (await readdir(directory)).filter((f) => f.endsWith('.sql')).sort();
  await tx(pool, async (c) => {
    // Uma migração por vez, mesmo com dois processos subindo juntos.
    await c.query("SELECT pg_advisory_xact_lock(hashtext('catraca:migrate'))");
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
    const { rows } = await c.query<{ name: string }>('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));
    for (const file of files) {
      if (applied.has(file)) continue;
      await c.query(await readFile(new URL(file, directory), 'utf8'));
      await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    }
  });
}
