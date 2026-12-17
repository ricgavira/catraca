import type { FastifyPluginAsync } from 'fastify';
import { requireRole, type User } from '../auth/session.js';
import { formField } from '../form.js';
import { purchase } from './purchase.js';
import { STATUS_LABEL, type TicketStatus } from './status.js';

interface TicketRow {
  status: TicketStatus;
  code: string;
  event_name: string;
}

/** Número digitado com espaços ou hífens de separação vira só dígitos; o resto o serviço recusa. */
const cleanCard = (value: string) => value.replace(/[\s-]/g, '');

export const ticketRoutes: FastifyPluginAsync = async (app) => {
  const { pool, now, random, delayScale } = app.deps;
  const participantOnly = { preHandler: requireRole('participant') };
  // `requireRole` já garantiu a sessão de participante.
  const participantOf = (req: { user?: User | null }): User => req.user!;

  app.post('/eventos/:id/comprar', participantOnly, async (req, reply) => {
    const user = participantOf(req);
    const result = await purchase(
      pool,
      {
        eventId: (req.params as { id: string }).id,
        buyerUserId: user.id,
        buyerEmail: user.email,
        cardNumber: cleanCard(formField(req.body, 'card')),
      },
      { now, random, delayScale },
    );
    if (result.ok) return reply.redirect('/meus-ingressos');
    switch (result.error) {
      case 'sold_out':
        return reply.code(409).view('ingressos/resultado', { message: 'Ingressos esgotados' });
      case 'event_not_available':
        return reply.code(404).view('ingressos/resultado', { message: 'Evento indisponível para compra' });
      case 'invalid_request':
        return reply
          .code(422)
          .view('ingressos/resultado', { message: 'Cartão inválido: informe os 16 dígitos do número' });
    }
  });

  app.get('/meus-ingressos', participantOnly, async (req, reply) => {
    const { rows } = await pool.query<TicketRow>(
      `SELECT t.status, t.code, e.name AS event_name
         FROM tickets t JOIN events e ON e.id = t.event_id
        WHERE t.buyer_user_id = $1
        ORDER BY t.created_at DESC, t.id`,
      [participantOf(req).id],
    );
    return reply.view('ingressos/meus', {
      tickets: rows.map((t) => ({
        status: t.status,
        statusLabel: STATUS_LABEL[t.status],
        code: t.code,
        eventName: t.event_name,
      })),
    });
  });
};
