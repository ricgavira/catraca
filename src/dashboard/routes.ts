import type { FastifyPluginAsync } from 'fastify';
import { formatBRL } from '../events/format.js';
import { eventDashboard } from './service.js';

// F07: painel do evento, como seção da página de gestão (ordem reservada: 300).
export const dashboardRoutes: FastifyPluginAsync = async (app) => {
  const { pool } = app.deps;

  app.manageSections.register({
    id: 'painel',
    order: 300,
    // Só números e rótulos fixos: nada vindo de usuário entra no HTML (que é confiável).
    async render({ event }) {
      const d = await eventDashboard(pool, event.id);
      const row = (label: string, metric: string, value: string) =>
        `<div><dt>${label}</dt><dd data-metric="${metric}">${value}</dd></div>`;
      return `<h2>Painel</h2>
<dl class="painel">
${row('Confirmados', 'confirmed', String(d.confirmed))}
${row('Pendentes', 'pending', String(d.pending))}
${row('Check-ins', 'checkins', String(d.checkIns))}
${row('Vagas disponíveis', 'available', String(d.availableSeats))}
${row('Receita', 'revenue', formatBRL(d.revenueCents))}
${row('Estornados', 'refunded', String(d.refunded))}
</dl>`;
    },
  });
};
