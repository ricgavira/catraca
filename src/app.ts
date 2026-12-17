import { fileURLToPath } from 'node:url';
import fastifyCookie from '@fastify/cookie';
import fastifyFormbody from '@fastify/formbody';
import { Eta } from 'eta';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { authRoutes } from './auth/routes.js';
import { currentUser } from './auth/session.js';
import { cancelRoutes } from './cancel/routes.js';
import { checkinRoutes } from './checkin/routes.js';
import { dashboardRoutes } from './dashboard/routes.js';
import { eventRoutes } from './events/routes.js';
import { createManageSections } from './events/sections.js';
import { partnerRoutes } from './partner/routes.js';
import { ticketRoutes } from './tickets/routes.js';

export interface AppDeps {
  pool: Pool;
  now(): Date;
  random(): number;
  delayScale: number;
  partnerKey: string;
  logger?: boolean;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: AppDeps;
  }
  interface FastifyReply {
    /** Renderiza `views/<name>.eta`; `it.user` é o usuário da sessão. */
    view(name: string, data?: object): FastifyReply;
  }
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });
  // `autoEscape` fica ligado: todo `<%= %>` é escapado.
  const eta = new Eta({
    views: fileURLToPath(new URL('../views/', import.meta.url)),
    autoEscape: true,
    cache: true,
  });

  app.decorate('deps', deps);
  // Seções da página de gestão: decorado antes dos plugins, para as features registrarem a sua.
  app.decorate('manageSections', createManageSections());
  app.decorateReply('view', function (name: string, data: object = {}) {
    const html = eta.render(name, { ...data, user: this.request.user ?? null });
    return this.type('text/html; charset=utf-8').send(html);
  });
  app.register(fastifyCookie);
  app.register(fastifyFormbody);
  app.addHook('preHandler', async (req) => {
    await currentUser(req);
  });

  app.get('/health', async () => {
    await deps.pool.query('SELECT 1');
    return { status: 'ok' };
  });

  // Um plugin por feature: cada uma preenche o seu sem editar este arquivo.
  app.register(authRoutes);
  app.register(eventRoutes);
  app.register(ticketRoutes);
  app.register(partnerRoutes, { prefix: '/api/partner' });
  app.register(checkinRoutes);
  app.register(cancelRoutes);
  app.register(dashboardRoutes);

  return app;
}
