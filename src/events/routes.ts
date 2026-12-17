import type { FastifyPluginAsync } from 'fastify';
import { requireRole } from '../auth/session.js';

// Páginas provisórias: a F02 substitui por vitrine e gestão de eventos.
export const eventRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', async (_req, reply) => reply.view('eventos/vitrine'));

  app.get('/organizador', { preHandler: requireRole('organizer') }, async (_req, reply) =>
    reply.view('eventos/organizador'),
  );
};
