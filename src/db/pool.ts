import pg from 'pg';

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: 10 });
  // Sem este ouvinte, a queda de uma conexão ociosa derruba o processo.
  pool.on('error', (err) => console.error('conexão ociosa com o banco caiu:', err.message));
  return pool;
}
