import type { Pool } from 'pg';
import { hashPassword } from '../auth/password.js';
import { newId } from './id.js';

const PASSWORD = 'catraca123';

const ACCOUNTS = [
  { name: 'Organizador A', email: 'org-a@catraca.test', role: 'organizer' },
  { name: 'Organizador B', email: 'org-b@catraca.test', role: 'organizer' },
  { name: 'Participante', email: 'participante@catraca.test', role: 'participant' },
] as const;

/** Contas fictícias de desenvolvimento. Pode rodar quantas vezes for preciso. */
export async function seed(pool: Pool): Promise<void> {
  for (const { name, email, role } of ACCOUNTS) {
    await pool.query(
      `INSERT INTO users (id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO NOTHING`,
      [newId('usr'), name, email, await hashPassword(PASSWORD), role],
    );
  }
}
