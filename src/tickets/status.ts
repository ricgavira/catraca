export type TicketStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'refunded';

/** Rótulo de cada status, para as telas (a API usa o próprio status). */
export const STATUS_LABEL: Record<TicketStatus, string> = {
  pending: 'pendente',
  confirmed: 'confirmado',
  declined: 'recusado',
  cancelled: 'cancelado',
  refunded: 'estornado',
};
