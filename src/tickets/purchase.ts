import { randomInt } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { tx } from '../db/tx.js';
import { lockEvent, occupiedSeats } from '../events/service.js';
import { simulateGateway } from './gateway.js';

export interface PurchaseInput {
  eventId: string;
  buyerUserId: string | null;
  buyerEmail: string;
  cardNumber: string;
}

export interface PurchaseDeps {
  now(): Date;
  random(): number;
  delayScale: number;
  /** Só para testes: gerador do código de 8 caracteres. */
  generateCode?(): string;
}

export type PurchaseResult =
  | { ok: true; ticketId: string; code: string; status: 'pending' }
  | { ok: false; error: 'invalid_request' | 'event_not_available' | 'sold_out' };

const CARD = /^\d{16}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

const randomString = (alphabet: string, length: number) =>
  Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join('');

/**
 * Compra de um ingresso. Ordem dos erros: `invalid_request`, `event_not_available`, `sold_out`.
 *
 * A trava da linha do evento (`FOR UPDATE`) vem ANTES da contagem: compras simultâneas do mesmo
 * evento se enfileiram nela e cada uma conta já com as anteriores gravadas. Não há contador de
 * vagas; a contagem sai dos ingressos. A resposta não espera o gateway: só grava o resultado
 * simulado e o horário em que ele "responde".
 */
export async function purchase(
  pool: Pool,
  input: PurchaseInput,
  deps: PurchaseDeps,
): Promise<PurchaseResult> {
  if (!CARD.test(input.cardNumber) || !EMAIL.test(input.buyerEmail)) {
    return { ok: false, error: 'invalid_request' };
  }

  return tx(pool, async (c): Promise<PurchaseResult> => {
    const event = await lockEvent(c, input.eventId);
    if (!event || !event.published_at || event.cancelled_at) {
      return { ok: false, error: 'event_not_available' };
    }
    if ((await occupiedSeats(c, event.id)) >= event.capacity) {
      return { ok: false, error: 'sold_out' };
    }

    const now = deps.now();
    const { outcome, delayMs } = simulateGateway(input.cardNumber, deps.random);
    const dueAt = new Date(now.getTime() + Math.round(delayMs * deps.delayScale));
    const ticketId = `tkt_${randomString(ID_ALPHABET, 14)}`;
    const code = await insertTicket(c, {
      ticketId,
      eventId: event.id,
      buyerUserId: input.buyerUserId,
      buyerEmail: input.buyerEmail,
      priceCents: event.price_cents,
      outcome,
      dueAt,
      now,
      generateCode: deps.generateCode ?? (() => randomString(ALPHABET, 8)),
    });
    return { ok: true, ticketId, code, status: 'pending' };
  });
}

interface NewTicket {
  ticketId: string;
  eventId: string;
  buyerUserId: string | null;
  buyerEmail: string;
  priceCents: number;
  outcome: string;
  dueAt: Date;
  now: Date;
  generateCode(): string;
}

/** Insere o ingresso com um código novo; em colisão do código sorteia outro. */
async function insertTicket(c: PoolClient, t: NewTicket): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = t.generateCode();
    const res = await c.query(
      `INSERT INTO tickets
         (id, code, event_id, buyer_user_id, buyer_email, price_cents, status,
          gateway_outcome, gateway_due_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, $9)
       ON CONFLICT (code) DO NOTHING`,
      [t.ticketId, code, t.eventId, t.buyerUserId, t.buyerEmail, t.priceCents, t.outcome, t.dueAt, t.now],
    );
    if (res.rowCount === 1) return code;
  }
  throw new Error('não foi possível gerar um código de ingresso único');
}
