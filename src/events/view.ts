import { formatBRL, formatDateTime, formatPriceInput, toInputValue } from './format.js';
import type { EventRow, EventWithSeats } from './service.js';

/** Valores de um formulário de evento, como texto. */
export interface FormValues {
  name: string;
  startsAt: string;
  venue: string;
  capacity: string;
  price: string;
}

export const EMPTY_FORM: FormValues = { name: '', startsAt: '', venue: '', capacity: '', price: '' };

export function formValuesOf(event: EventRow): FormValues {
  return {
    name: event.name,
    startsAt: toInputValue(event.starts_at),
    venue: event.venue,
    capacity: String(event.capacity),
    price: formatPriceInput(event.price_cents),
  };
}

export function stateLabel(event: EventRow): string {
  if (event.cancelled_at) return 'Cancelado';
  return event.published_at ? 'Publicado' : 'Rascunho';
}

function seatsLabel(seats: number): string {
  if (seats === 0) return 'Ingressos esgotados';
  return seats === 1 ? '1 vaga disponível' : `${seats} vagas disponíveis`;
}

/** Dados prontos para as listas (vitrine e área do organizador). */
export function listItem(event: EventWithSeats) {
  return {
    id: event.id,
    name: event.name,
    venue: event.venue,
    startsAt: formatDateTime(event.starts_at),
    price: formatBRL(event.price_cents),
    seats: seatsLabel(event.availableSeats),
    availableSeats: event.availableSeats,
    state: stateLabel(event),
  };
}
