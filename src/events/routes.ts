import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { requireRole, type User } from '../auth/session.js';
import { formField } from '../form.js';
import {
  createEvent,
  getOwnedEvent,
  listOnSale,
  listOwned,
  publishEvent,
  updateEvent,
  type EventRow,
} from './service.js';
import { parseEventForm } from './validate.js';
import { EMPTY_FORM, formValuesOf, listItem, stateLabel, type FormValues } from './view.js';

const FIELDS = ['name', 'startsAt', 'venue', 'capacity', 'price'] as const;

const submitted = (body: unknown): FormValues =>
  Object.fromEntries(FIELDS.map((f) => [f, formField(body, f)])) as unknown as FormValues;

interface ManageOptions {
  code?: number;
  errors?: string[];
  values?: FormValues;
}

export const eventRoutes: FastifyPluginAsync = async (app) => {
  const { pool } = app.deps;
  const organizerOnly = { preHandler: requireRole('organizer') };
  // `requireRole` já garantiu a sessão de organizador.
  const organizerOf = (req: FastifyRequest): User => req.user!;

  // Evento inexistente e evento alheio respondem igual, sem dado algum do evento.
  const notFound = (reply: FastifyReply) =>
    reply.code(404).view('erro', { message: 'Evento não encontrado' });

  const ownedOrNull = (req: FastifyRequest) =>
    getOwnedEvent(pool, organizerOf(req).id, (req.params as { id: string }).id);

  async function renderManage(
    req: FastifyRequest,
    reply: FastifyReply,
    event: EventRow,
    { code = 200, errors = [], values }: ManageOptions = {},
  ) {
    const sections: { id: string; html: string }[] = [];
    // Em série e antes de responder: uma seção que falha não deixa página pela metade.
    for (const section of app.manageSections.list()) {
      sections.push({
        id: section.id,
        html: await section.render({ event, organizer: organizerOf(req), req }),
      });
    }
    return reply.code(code).view('gestao/index', {
      event: { id: event.id, name: event.name, state: stateLabel(event) },
      editable: !event.cancelled_at,
      publishable: !event.cancelled_at && !event.published_at,
      values: values ?? formValuesOf(event),
      errors,
      sections,
    });
  }

  app.get('/', async (_req, reply) => {
    const events = await listOnSale(pool);
    return reply.view('eventos/vitrine', { events: events.map(listItem) });
  });

  app.get('/organizador', organizerOnly, async (req, reply) => {
    const events = await listOwned(pool, organizerOf(req).id);
    return reply.view('eventos/organizador', { events: events.map(listItem) });
  });

  app.get('/organizador/eventos/novo', organizerOnly, async (_req, reply) =>
    reply.view('eventos/novo', { values: EMPTY_FORM, errors: [] }),
  );

  app.post('/organizador/eventos/novo', organizerOnly, async (req, reply) => {
    const parsed = parseEventForm(req.body, app.deps.now());
    if (!parsed.ok) {
      return reply
        .code(422)
        .view('eventos/novo', { values: submitted(req.body), errors: parsed.errors });
    }
    const event = await createEvent(pool, organizerOf(req).id, parsed.value);
    return reply.redirect(`/organizador/eventos/${event.id}`);
  });

  app.get('/organizador/eventos/:id', organizerOnly, async (req, reply) => {
    const event = await ownedOrNull(req);
    if (!event) return notFound(reply);
    return renderManage(req, reply, event);
  });

  app.post('/organizador/eventos/:id/editar', organizerOnly, async (req, reply) => {
    const event = await ownedOrNull(req);
    if (!event) return notFound(reply);
    const values = submitted(req.body);
    const cancelledMessage = 'Evento cancelado não pode ser editado';
    if (event.cancelled_at) return renderManage(req, reply, event, { code: 409, errors: [cancelledMessage] });

    const parsed = parseEventForm(req.body, app.deps.now());
    if (!parsed.ok) return renderManage(req, reply, event, { code: 422, errors: parsed.errors, values });

    const result = await updateEvent(pool, organizerOf(req).id, event.id, parsed.value);
    switch (result.status) {
      case 'ok':
        return reply.redirect(`/organizador/eventos/${event.id}`);
      case 'not_found':
        return notFound(reply);
      case 'cancelled':
        return renderManage(req, reply, (await ownedOrNull(req)) ?? event, { code: 409, errors: [cancelledMessage] });
      case 'capacity_below_occupied':
        return renderManage(req, reply, event, {
          code: 422,
          errors: [`Lotação não pode ser menor que as vagas ocupadas (${result.occupied})`],
          values,
        });
    }
  });

  app.post('/organizador/eventos/:id/publicar', organizerOnly, async (req, reply) => {
    const event = await ownedOrNull(req);
    if (!event) return notFound(reply);

    const result = await publishEvent(pool, organizerOf(req).id, event.id, app.deps.now());
    if (result === 'not_found') return notFound(reply);
    if (result === 'cancelled') {
      const current = (await ownedOrNull(req)) ?? event;
      return renderManage(req, reply, current, { code: 409, errors: ['Evento cancelado não pode ser publicado'] });
    }
    return reply.redirect(`/organizador/eventos/${event.id}`);
  });
};
