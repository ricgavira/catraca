import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { requireRole } from '../auth/session.js';
import { escapeHtml, formatDateTime } from '../events/format.js';
import { getOwnedEvent } from '../events/service.js';
import { formField } from '../form.js';
import { cancelEvent } from './service.js';

const DRAFT_MESSAGE = 'Só evento publicado pode ser cancelado';
const ALREADY_MESSAGE = 'Evento já cancelado';
const CONFIRM_MESSAGE = 'Confirme o cancelamento marcando a caixa de confirmação';
const NOT_FOUND_MESSAGE = 'Evento não encontrado';

const showMessage = (reply: FastifyReply, code: number, text: string) =>
  reply.code(code).view('erro', { message: text });

export const cancelRoutes: FastifyPluginAsync = async (app) => {
  const { pool, now } = app.deps;

  // Seção da página de gestão (ordem reservada: 200). O HTML devolvido é confiável: escapa tudo.
  app.manageSections.register({
    id: 'cancelamento',
    order: 200,
    async render({ event }) {
      if (event.cancelled_at) {
        return `<h2>Cancelamento</h2>
<p><strong>Evento cancelado</strong> em ${escapeHtml(formatDateTime(event.cancelled_at))}.
Ingressos confirmados foram estornados e os pendentes, cancelados.</p>`;
      }
      if (!event.published_at) {
        return `<h2>Cancelamento</h2>
<p>${DRAFT_MESSAGE}. Publique o evento antes, se for o caso.</p>`;
      }
      return `<h2>Cancelamento</h2>
<form method="post" action="/organizador/eventos/${escapeHtml(event.id)}/cancelar">
  <label><input type="checkbox" name="confirm" value="sim" required>
    Confirmo o cancelamento de "${escapeHtml(event.name)}", que não pode ser desfeito</label>
  <button type="submit">Cancelar evento</button>
</form>`;
    },
  });

  app.post('/organizador/eventos/:id/cancelar', { preHandler: requireRole('organizer') }, async (req, reply) => {
    const organizerId = req.user!.id;
    const { id } = req.params as { id: string };
    // Posse antes de qualquer outra coisa: evento alheio é 404 sem dados.
    const owned = await getOwnedEvent(pool, organizerId, id);
    if (!owned) return showMessage(reply, 404, NOT_FOUND_MESSAGE);
    if (formField(req.body, 'confirm') !== 'sim') return showMessage(reply, 422, CONFIRM_MESSAGE);

    switch (await cancelEvent(pool, organizerId, owned.id, now())) {
      case 'ok':
        return reply.redirect(`/organizador/eventos/${owned.id}`);
      case 'not_published':
        return showMessage(reply, 409, DRAFT_MESSAGE);
      case 'already_cancelled':
        return showMessage(reply, 409, ALREADY_MESSAGE);
      case 'not_found':
        return showMessage(reply, 404, NOT_FOUND_MESSAGE);
    }
  });
};
