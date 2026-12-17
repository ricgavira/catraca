import type { FastifyPluginAsync } from 'fastify';
import { requireRole } from '../auth/session.js';
import { escapeHtml } from '../events/format.js';
import { getOwnedEvent } from '../events/service.js';
import { formField } from '../form.js';
import { CHECKIN_MESSAGES, checkIn, type CheckInMessage } from './service.js';

const KEY: Record<CheckInMessage, string> = {
  [CHECKIN_MESSAGES.invalid]: 'invalid',
  [CHECKIN_MESSAGES.cancelled]: 'cancelled',
  [CHECKIN_MESSAGES.unconfirmed]: 'unconfirmed',
  [CHECKIN_MESSAGES.used]: 'used',
  [CHECKIN_MESSAGES.released]: 'released',
};

// F05: check-in, como seção da página de gestão (F02) e a ação que ela dispara.
export const checkinRoutes: FastifyPluginAsync = async (app) => {
  const { pool } = app.deps;

  app.manageSections.register({
    id: 'checkin',
    order: 100,
    async render({ event }) {
      return `<h2>Check-in</h2>
<form method="post" action="/organizador/eventos/${escapeHtml(event.id)}/checkin">
  <label>Código do ingresso <input name="code" required autocomplete="off"></label>
  <button type="submit">Conferir</button>
</form>
<div data-checkin-result aria-live="polite"></div>`;
    },
  });

  app.post('/organizador/eventos/:id/checkin', { preHandler: requireRole('organizer') }, async (req, reply) => {
    const organizer = req.user!;
    const eventId = (req.params as { id: string }).id;
    // Evento inexistente e alheio respondem igual, sem dado algum do evento.
    const event = await getOwnedEvent(pool, organizer.id, eventId);
    if (!event) return reply.code(404).view('erro', { message: 'Evento não encontrado' });

    const code = formField(req.body, 'code');
    const message = await checkIn(pool, organizer.id, event.id, code, app.deps.now());
    return reply.view('checkin/resultado', {
      event: { id: event.id, name: event.name },
      code: code.trim(),
      message,
      key: KEY[message],
    });
  });
};
