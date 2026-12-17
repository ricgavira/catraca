import { formField } from '../form.js';
import { toInputValue } from './format.js';

export interface EventValues {
  name: string;
  startsAt: Date;
  venue: string;
  capacity: number;
  priceCents: number;
}

export type ParsedEvent = { ok: true; value: EventValues } | { ok: false; errors: string[] };

// Sem separador de milhar; até 7 dígitos de reais mantém o valor dentro de um integer.
const PRICE = /^(\d{1,7})(?:[.,](\d{1,2}))?$/;
const CAPACITY = /^\d{1,7}$/;
// Valor de `datetime-local`: `2030-01-15T20:00`, com segundos opcionais.
const LOCAL_DATE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/;

// Brasil sem horário de verão desde 2019: São Paulo é UTC-03:00 o ano todo.
const OFFSET = '-03:00';

function parseStartsAt(raw: string): Date | null {
  const m = LOCAL_DATE.exec(raw);
  if (!m) return null;
  const date = new Date(`${m[1]}T${m[2]}:${m[3] ?? '00'}${OFFSET}`);
  if (Number.isNaN(date.getTime())) return null;
  // Rejeita datas que o motor "corrige" (31/02 vira 03/03).
  return toInputValue(date) === `${m[1]}T${m[2]}` ? date : null;
}

/** Lê o formulário de evento; todas as mensagens saem juntas. Preço em reais vira centavos. */
export function parseEventForm(body: unknown, now: Date): ParsedEvent {
  const errors: string[] = [];
  const name = formField(body, 'name').trim();
  const venue = formField(body, 'venue').trim();

  if (!name) errors.push('Nome é obrigatório');
  if (!venue) errors.push('Local é obrigatório');

  const startsAt = parseStartsAt(formField(body, 'startsAt').trim());
  if (!startsAt) errors.push('Data e hora de início inválidas');
  else if (startsAt.getTime() <= now.getTime()) {
    errors.push('Data de início precisa estar no futuro');
  }

  const capacityText = formField(body, 'capacity').trim();
  const capacity = CAPACITY.test(capacityText) ? Number(capacityText) : 0;
  if (capacity < 1) errors.push('Lotação precisa ser um número inteiro, no mínimo 1');

  const price = PRICE.exec(formField(body, 'price').trim());
  const priceCents = price ? Number(price[1]) * 100 + Number((price[2] ?? '').padEnd(2, '0')) : 0;
  if (priceCents < 1) errors.push('Preço precisa ser maior que zero, em reais; decimais com vírgula ou ponto, sem separador de milhar, até R$ 9.999.999,99 (ex.: 100,00)');

  if (errors.length > 0 || !startsAt) return { ok: false, errors };
  return { ok: true, value: { name, startsAt, venue, capacity, priceCents } };
}
