import type { FastifyRequest } from 'fastify';
import type { User } from '../auth/session.js';
import type { EventRow } from './service.js';

/** O que uma seção recebe ao ser renderizada na página de gestão de um evento. */
export interface ManageContext {
  /** Evento do organizador logado, já verificado: nunca é de outro organizador. */
  event: EventRow;
  organizer: User;
  req: FastifyRequest;
}

export interface ManageSection {
  /** Único. Vira `<section data-section="id">`. */
  id: string;
  /** Posição na página, crescente. Reservados: check-in 100, cancelamento 200, painel 300. */
  order: number;
  /** HTML confiável: a página não escapa de novo, então a seção escapa o que for de usuário. */
  render(ctx: ManageContext): Promise<string>;
}

export interface ManageSections {
  /** Lança erro se já existe seção com o mesmo `id`. */
  register(section: ManageSection): void;
  /** Seções em ordem crescente de `order`; empate por `id`. */
  list(): ManageSection[];
}

declare module 'fastify' {
  interface FastifyInstance {
    manageSections: ManageSections;
  }
}

export function createManageSections(): ManageSections {
  const sections = new Map<string, ManageSection>();
  return {
    register(section) {
      if (sections.has(section.id)) {
        throw new Error(`Já existe uma seção de gestão com id "${section.id}"`);
      }
      sections.set(section.id, section);
    },
    list() {
      return [...sections.values()].sort(
        (a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
    },
  };
}
