import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { toInputValue } from '../events/format.js';
import { listOnSale } from '../events/service.js';
import { purchase } from '../tickets/purchase.js';
import type { TicketStatus } from '../tickets/status.js';

const sha = (s: string) => createHash('sha256').update(s).digest();

/** Comparação em tempo constante (os dois lados viram hashes do mesmo tamanho). */
function sameKey(given: unknown, expected: string): boolean {
  return typeof given === 'string' && timingSafeEqual(sha(given), sha(expected));
}

/** O Postgres recusa NUL em texto (daria 500); trocado por um caractere que nenhum id tem. */
const safeId = (id: string) => id.replaceAll('\0', '�');

/** `application/json` e variantes `+json`, com ou sem parâmetros (charset). */
const JSON_TYPE = /^application\/(?:[\w.-]+\+)?json\s*(?:;|$)/i;

/** Sem surrogate solto (o `isWellFormed` do ES2024 ainda não está nos tipos do projeto). */
function wellFormed(text: string): boolean {
  try {
    encodeURIComponent(text);
    return true;
  } catch {
    return false;
  }
}

const invalid = (reply: FastifyReply) => reply.code(422).send({ error: 'invalid_request' });

/** `2030-01-15T20:00:00-03:00`: o instante no fuso de São Paulo (sem horário de verão desde 2019). */
const isoSaoPaulo = (d: Date) => `${toInputValue(d)}:00-03:00`;

interface TicketRow {
  id: string;
  code: string;
  event_id: string;
  status: TicketStatus;
  checked_in: boolean;
}

/**
 * F04: API de parceiros, registrada em /api/partner. A chave está em app.deps.partnerKey.
 * O plugin tem corpo e erros próprios: nada do que vem do parceiro vira 400/415 do Fastify.
 */
export const partnerRoutes: FastifyPluginAsync = async (app) => {
  const { pool, now, random, delayScale, partnerKey } = app.deps;

  // Falha inesperada: 500 sem mensagem nem stack (vão para o log). Erro 4xx do Fastify, como corpo
  // grande demais (413), é pedido inválido. A chave já foi conferida em onRequest.
  app.setErrorHandler((err, req, reply) => {
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return invalid(reply);
    req.log.error({ err }, 'erro inesperado na API de parceiros');
    return reply.code(500).send({ error: 'internal_error' });
  });

  // A chave vem antes de tudo, inclusive do corpo: roda em onRequest.
  app.addHook('onRequest', async (req, reply) => {
    if (!sameKey(req.headers['x-api-key'], partnerKey)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
  });

  // Qualquer content-type (ou nenhum) chega como texto; o JSON é lido na rota.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'string' }, (_req, body, done) => done(null, body));

  app.get('/events', async () => {
    const events = await listOnSale(pool);
    return events.map((e) => ({
      id: e.id,
      name: e.name,
      startsAt: isoSaoPaulo(e.starts_at),
      priceCents: e.price_cents,
      availableSeats: e.availableSeats,
    }));
  });

  app.post('/events/:eventId/purchases', async (req, reply) => {
    // Só corpo JSON: outro content-type, ou nenhum, é pedido inválido (422), nunca 400/415.
    if (!JSON_TYPE.test(req.headers['content-type'] ?? '')) return invalid(reply);
    let body: unknown;
    try {
      body = typeof req.body === 'string' && req.body !== '' ? JSON.parse(req.body) : undefined;
    } catch {
      return invalid(reply);
    }
    const { buyerEmail, cardNumber } = (body ?? {}) as Record<string, unknown>;
    if (typeof buyerEmail !== 'string' || typeof cardNumber !== 'string') return invalid(reply);
    // O Postgres recusa NUL e texto mal formado (surrogate solto): seria 500.
    if (buyerEmail.length > 254 || buyerEmail.includes('\0') || !wellFormed(buyerEmail)) {
      return invalid(reply);
    }

    const result = await purchase(
      pool,
      {
        eventId: safeId((req.params as { eventId: string }).eventId),
        buyerUserId: null,
        buyerEmail,
        // O cartão segue exatamente como chegou: "4000 0000..." é inválido.
        cardNumber,
      },
      { now, random, delayScale },
    );
    if (result.ok) {
      return reply
        .code(202)
        .send({ ticketId: result.ticketId, code: result.code, status: result.status });
    }
    switch (result.error) {
      case 'invalid_request':
        return invalid(reply);
      case 'event_not_available':
        return reply.code(404).send({ error: 'event_not_available' });
      case 'sold_out':
        return reply.code(409).send({ error: 'sold_out' });
    }
  });

  app.get('/tickets/:ticketId', async (req, reply) => {
    const { rows } = await pool.query<TicketRow>(
      `SELECT id, code, event_id, status, checked_in_at IS NOT NULL AS checked_in
         FROM tickets WHERE id = $1`,
      [safeId((req.params as { ticketId: string }).ticketId)],
    );
    const t = rows[0];
    if (!t) return reply.code(404).send({ error: 'ticket_not_found' });
    return {
      ticketId: t.id,
      code: t.code,
      eventId: t.event_id,
      status: t.status,
      checkedIn: t.checked_in,
    };
  });
};
