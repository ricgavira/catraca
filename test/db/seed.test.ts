import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../../src/db/migrate.js';
import { seed } from '../../src/db/seed.js';
import { tx } from '../../src/db/tx.js';
import { testPool } from '../helpers.js';

let pool: Pool;
beforeAll(async () => {
  pool = await testPool();
});
afterAll(async () => {
  await pool?.end();
});

describe('migração e seed', () => {
  it('migrar de novo não falha', async () => {
    await expect(migrate(pool)).resolves.toBeUndefined();
  });

  it('seed roda duas vezes sem erro e deixa 3 usuários', async () => {
    await seed(pool);
    await seed(pool);

    const { rows } = await pool.query('SELECT email, role FROM users ORDER BY email');

    expect(rows).toEqual([
      { email: 'org-a@catraca.test', role: 'organizer' },
      { email: 'org-b@catraca.test', role: 'organizer' },
      { email: 'participante@catraca.test', role: 'participant' },
    ]);
  });
});

describe('tx', () => {
  const insert = (id: string) =>
    `INSERT INTO users (id, name, email, password_hash, role)
     VALUES ('${id}', 'x', '${id}@example.com', 'x', 'participant')`;
  const exists = async (id: string) =>
    (await pool.query('SELECT 1 FROM users WHERE id = $1', [id])).rowCount === 1;

  it('grava quando a função termina', async () => {
    const result = await tx(pool, async (c) => {
      await c.query(insert('gravado'));
      return 42;
    });

    expect(result).toBe(42);
    expect(await exists('gravado')).toBe(true);
  });

  it('desfaz quando a função lança erro', async () => {
    const failure = tx(pool, async (c) => {
      await c.query(insert('desfeito'));
      throw new Error('falhou');
    });

    await expect(failure).rejects.toThrow('falhou');
    expect(await exists('desfeito')).toBe(false);
  });
});
