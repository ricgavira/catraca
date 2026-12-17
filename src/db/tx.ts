import type { Pool, PoolClient } from 'pg';

/** Executa `fn` em uma transação: COMMIT se terminar, ROLLBACK se lançar erro. */
export async function tx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    // Se o ROLLBACK falhar, o erro original é o que interessa.
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
