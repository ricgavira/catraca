import type { FastifyPluginAsync } from 'fastify';
import { newId } from '../db/id.js';
import { formField } from '../form.js';
import { hashPassword, verifyPassword } from './password.js';
import { endSession, startSession, type Role } from './session.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UNIQUE_VIOLATION = '23505';

const normalizeEmail = (value: string) => value.trim().toLowerCase();

export const authRoutes: FastifyPluginAsync = async (app) => {
  const { pool } = app.deps;

  app.get('/cadastro', async (_req, reply) => reply.view('auth/cadastro'));

  app.post('/cadastro', async (req, reply) => {
    const name = formField(req.body, 'name').trim();
    const email = normalizeEmail(formField(req.body, 'email'));
    const password = formField(req.body, 'password');
    const refuse = (status: number, error: string) =>
      reply.code(status).view('auth/cadastro', { error, name, email });

    if (!name || !password) return refuse(422, 'Preencha nome, e-mail e senha');
    if (!EMAIL.test(email)) return refuse(422, 'E-mail inválido');

    const id = newId('usr');
    try {
      await pool.query(
        `INSERT INTO users (id, name, email, password_hash, role)
         VALUES ($1, $2, $3, $4, 'participant')`,
        [id, name, email, await hashPassword(password)],
      );
    } catch (err) {
      if ((err as { code?: string }).code === UNIQUE_VIOLATION) {
        return refuse(409, 'E-mail já cadastrado');
      }
      throw err;
    }
    await startSession(req, reply, id);
    return reply.redirect('/');
  });

  app.get('/entrar', async (_req, reply) => reply.view('auth/entrar'));

  app.post('/entrar', async (req, reply) => {
    const email = normalizeEmail(formField(req.body, 'email'));
    const { rows } = await pool.query<{ id: string; password_hash: string; role: Role }>(
      'SELECT id, password_hash, role FROM users WHERE email = $1',
      [email],
    );
    const user = rows[0];
    if (!user || !(await verifyPassword(formField(req.body, 'password'), user.password_hash))) {
      return reply
        .code(401)
        .view('auth/entrar', { error: 'E-mail ou senha inválidos', email });
    }
    await startSession(req, reply, user.id);
    return reply.redirect(user.role === 'organizer' ? '/organizador' : '/');
  });

  app.post('/sair', async (req, reply) => {
    await endSession(req, reply);
    return reply.redirect('/');
  });
};
