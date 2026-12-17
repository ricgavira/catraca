import { randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';

const COOKIE = 'session';
const LIFETIME_SECONDS = 7 * 24 * 60 * 60;

export type Role = 'organizer' | 'participant';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** `undefined` antes da primeira consulta; `null` para visitante. */
    user?: User | null;
  }
}

export async function currentUser(req: FastifyRequest): Promise<User | null> {
  if (req.user !== undefined) return req.user;
  const token = req.cookies[COOKIE];
  if (!token) return (req.user = null);
  const { pool, now } = req.server.deps;
  const { rows } = await pool.query<User>(
    `SELECT u.id, u.name, u.email, u.role
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = $1 AND s.expires_at > $2`,
    [token, now()],
  );
  return (req.user = rows[0] ?? null);
}

/** preHandler: visitante vai para `/entrar`; papel errado recebe 403. */
export function requireRole(role: Role): preHandlerAsyncHookHandler {
  return async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return reply.redirect('/entrar');
    if (user.role !== role) return reply.code(403).view('erro', { message: 'Acesso negado' });
  };
}

export async function startSession(
  req: FastifyRequest,
  reply: FastifyReply,
  userId: string,
): Promise<void> {
  await endSession(req, reply);
  const { pool, now } = req.server.deps;
  const token = randomBytes(32).toString('hex');
  await pool.query('INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, $3)', [
    token,
    userId,
    new Date(now().getTime() + LIFETIME_SECONDS * 1000),
  ]);
  reply.setCookie(COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: LIFETIME_SECONDS,
  });
}

export async function endSession(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = req.cookies[COOKIE];
  if (!token) return;
  await req.server.deps.pool.query('DELETE FROM sessions WHERE token = $1', [token]);
  reply.clearCookie(COOKIE, { path: '/' });
}
