import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { seed } from '../../src/db/seed.js';
import { createEvent, publishEvent } from '../../src/events/service.js';
import { testApp, testPool } from '../helpers.js';

export const KEY = 'test-key';
export const NOW = new Date('2026-12-16T12:00:00-03:00');

export interface Ctx {
  pool: Pool;
  app: FastifyInstance;
  organizer: string;
}

export async function setup(): Promise<Ctx> {
  const pool = await testPool();
  await seed(pool);
  const app = testApp(pool, { now: () => NOW, partnerKey: KEY });
  const organizer = (await pool.query("SELECT id FROM users WHERE email = 'org-a@catraca.test'"))
    .rows[0].id as string;
  return { pool, app, organizer };
}

export async function teardown(ctx: Ctx | undefined): Promise<void> {
  await ctx?.app.close();
  await ctx?.pool.end();
}

export async function newEvent(
  ctx: Ctx,
  opts: { capacity?: number; publish?: boolean; name?: string; priceCents?: number } = {},
): Promise<string> {
  const event = await createEvent(ctx.pool, ctx.organizer, {
    name: opts.name ?? 'Jazz no Porão',
    startsAt: new Date('2030-01-15T20:00:00-03:00'),
    venue: 'Bar do Zé',
    capacity: opts.capacity ?? 5,
    priceCents: opts.priceCents ?? 10000,
  });
  if (opts.publish !== false) await publishEvent(ctx.pool, ctx.organizer, event.id, NOW);
  return event.id;
}

export const cancelEvent = (ctx: Ctx, id: string) =>
  ctx.pool.query('UPDATE events SET cancelled_at = now() WHERE id = $1', [id]);

export const ticketCount = async (ctx: Ctx, eventId?: string) =>
  Number(
    (
      await ctx.pool.query(
        'SELECT count(*) FROM tickets WHERE $1::text IS NULL OR event_id = $1',
        [eventId ?? null],
      )
    ).rows[0].count,
  );

export const GOOD = { buyerEmail: 'ana@example.com', cardNumber: '4000000000000001' };

/** POST de compra; `body` string vai como está, objeto vai como JSON. */
export function buy(
  ctx: Ctx,
  eventId: string,
  body: unknown,
  headers: Record<string, string> = { 'x-api-key': KEY, 'content-type': 'application/json' },
) {
  return ctx.app.inject({
    method: 'POST',
    url: `/api/partner/events/${eventId}/purchases`,
    headers,
    payload: typeof body === 'string' || body === undefined ? (body as string) : JSON.stringify(body),
  });
}

export const getWithKey = (ctx: Ctx, url: string) =>
  ctx.app.inject({ method: 'GET', url, headers: { 'x-api-key': KEY } });
