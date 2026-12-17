import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkIn } from '../../src/checkin/service.js';
import { seed } from '../../src/db/seed.js';
import { testApp, testPool } from '../helpers.js';

const NOW = new Date('2026-12-16T12:00:00-03:00');
const MSG = {
  invalid: 'Ingresso inválido para este evento',
  cancelled: 'Evento cancelado',
  unconfirmed: 'Ingresso não confirmado',
  used: 'Ingresso já utilizado',
  ok: 'Entrada liberada',
};

let pool: Pool;
let app: FastifyInstance;
let orgA: string;
let orgB: string;
let participant: string;
let orgAId: string;
let orgBId: string;
let n = 0;

async function signIn(email: string): Promise<string> {
  const login = testApp(pool, { now: () => NOW });
  const res = await login.inject({
    method: 'POST',
    url: '/entrar',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ email, password: 'catraca123' }).toString(),
  });
  await login.close();
  return res.cookies.find((c) => c.name === 'session')!.value;
}

async function mkEvent(organizerId: string): Promise<string> {
  const id = `evt_ci${++n}`;
  await pool.query(
    `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents, published_at)
     VALUES ($1, $2, 'Show <b>Check-in</b>', '2030-01-15T20:00:00-03:00', 'Bar', 50, 10000, now())`,
    [id, organizerId],
  );
  return id;
}

async function mkTicket(eventId: string, status = 'confirmed'): Promise<string> {
  const code = `AB12CD${String(++n).padStart(2, '0')}`;
  await pool.query(
    `INSERT INTO tickets (id, code, event_id, buyer_email, price_cents, status, gateway_outcome, gateway_due_at)
     VALUES ($1, $2, $3, 'participante@catraca.test', 10000, $4, 'approved', now())`,
    [`tkt_ci${n}`, code, eventId, status],
  );
  return code;
}

const post = (session: string | undefined, eventId: string, code: string) =>
  app.inject({
    method: 'POST',
    url: `/organizador/eventos/${eventId}/checkin`,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    cookies: session ? { session } : {},
    payload: new URLSearchParams({ code }).toString(),
  });

const checkedIn = async (code: string) =>
  (await pool.query('SELECT checked_in_at FROM tickets WHERE code = $1', [code])).rows[0]
    .checked_in_at as Date | null;

beforeAll(async () => {
  pool = await testPool();
  await seed(pool);
  orgA = await signIn('org-a@catraca.test');
  orgB = await signIn('org-b@catraca.test');
  participant = await signIn('participante@catraca.test');
  const id = async (email: string) =>
    (await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0]!.id;
  orgAId = await id('org-a@catraca.test');
  orgBId = await id('org-b@catraca.test');
});
beforeEach(() => {
  app = testApp(pool, { now: () => NOW });
});
afterEach(async () => {
  await app.close();
});
afterAll(async () => {
  await pool.end();
});

describe('mensagens de R10, na ordem', () => {
  it('1: código inexistente é inválido', async () => {
    const ev = await mkEvent(orgAId);
    const res = await post(orgA, ev, 'ZZZZZZZZ');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(MSG.invalid);
  });

  it('1: código de outro evento é inválido e não é marcado', async () => {
    const ev = await mkEvent(orgAId);
    const other = await mkEvent(orgAId);
    const code = await mkTicket(other);
    const res = await post(orgA, ev, code);
    expect(res.body).toContain(MSG.invalid);
    expect(await checkedIn(code)).toBeNull();
  });

  it('1 vence 2: código de outro evento, com o evento cancelado, segue inválido', async () => {
    const ev = await mkEvent(orgAId);
    const other = await mkEvent(orgAId);
    const code = await mkTicket(other);
    await pool.query('UPDATE events SET cancelled_at = now() WHERE id = $1', [ev]);
    expect((await post(orgA, ev, code)).body).toContain(MSG.invalid);
    expect((await post(orgA, ev, 'ZZZZZZZZ')).body).toContain(MSG.invalid);
  });

  it('2: evento cancelado; vale também para estornado e já usado (2 vence 3 e 4)', async () => {
    const ev = await mkEvent(orgAId);
    const confirmed = await mkTicket(ev);
    const refunded = await mkTicket(ev, 'refunded');
    const used = await mkTicket(ev);
    await pool.query('UPDATE tickets SET checked_in_at = now() WHERE code = $1', [used]);
    await pool.query('UPDATE events SET cancelled_at = now() WHERE id = $1', [ev]);
    for (const code of [confirmed, refunded, used]) {
      expect((await post(orgA, ev, code)).body).toContain(MSG.cancelled);
    }
    expect(await checkedIn(confirmed)).toBeNull();
  });

  it('3: pendente, recusado, cancelado e estornado não estão confirmados', async () => {
    const ev = await mkEvent(orgAId);
    for (const status of ['pending', 'declined', 'cancelled', 'refunded']) {
      const code = await mkTicket(ev, status);
      expect((await post(orgA, ev, code)).body).toContain(MSG.unconfirmed);
      expect(await checkedIn(code)).toBeNull();
    }
  });

  it('3 vence 4: estornado que já tinha entrado diz não confirmado', async () => {
    const ev = await mkEvent(orgAId);
    const code = await mkTicket(ev, 'refunded');
    await pool.query('UPDATE tickets SET checked_in_at = now() WHERE code = $1', [code]);
    expect((await post(orgA, ev, code)).body).toContain(MSG.unconfirmed);
  });

  it('5 e 4: confirmado libera a entrada; a segunda vez diz já utilizado', async () => {
    const ev = await mkEvent(orgAId);
    const code = await mkTicket(ev);
    const first = await post(orgA, ev, code);
    expect(first.statusCode).toBe(200);
    expect(first.body).toContain(MSG.ok);
    const at = await checkedIn(code);
    expect(at).toEqual(NOW);
    const second = await post(orgA, ev, code);
    expect(second.body).toContain(MSG.used);
    expect(second.body).not.toContain(MSG.ok);
    expect(await checkedIn(code)).toEqual(at);
  });
});

describe('código digitado (F05-AC3)', () => {
  it('" ab12cd34 " é aceito como AB12CD34', async () => {
    const ev = await mkEvent(orgAId);
    const code = await mkTicket(ev);
    const res = await post(orgA, ev, ` ${code.toLowerCase()} `);
    expect(res.body).toContain(MSG.ok);
    expect(await checkedIn(code)).not.toBeNull();
  });

  it('checkIn normaliza direto', async () => {
    const ev = await mkEvent(orgAId);
    const code = await mkTicket(ev);
    expect(await checkIn(pool, orgAId, ev, `\t${code.toLowerCase()}\n`, NOW)).toBe(MSG.ok);
  });

  it('vazio é inválido', async () => {
    const ev = await mkEvent(orgAId);
    expect((await post(orgA, ev, '   ')).body).toContain(MSG.invalid);
    expect(await checkIn(pool, orgAId, ev, '   ', NOW)).toBe(MSG.invalid);
  });

  it('byte NUL, texto muito longo e espaço interno são inválidos, sem erro 500', async () => {
    const ev = await mkEvent(orgAId);
    await mkTicket(ev);
    const bad = ['\0', 'AB12CD01\0', 'A'.repeat(65), 'A'.repeat(100000), 'AB 12'];
    for (const code of bad) {
      const res = await post(orgA, ev, code);
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain(MSG.invalid);
      expect(await checkIn(pool, orgAId, ev, code, NOW)).toBe(MSG.invalid);
    }
    const nul = await app.inject({
      method: 'POST',
      url: `/organizador/eventos/${ev}/checkin`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cookies: { session: orgA },
      payload: 'code=%00',
    });
    expect(nul.statusCode).toBe(200);
    expect(nul.body).toContain(MSG.invalid);
  });
});

describe('simultâneo (F05-AC2)', () => {
  it('dez check-ins do mesmo código liberam uma única entrada', async () => {
    const ev = await mkEvent(orgAId);
    const code = await mkTicket(ev);
    const results = await Promise.all(Array.from({ length: 10 }, () => checkIn(pool, orgAId, ev, code, NOW)));
    expect(results.filter((m) => m === MSG.ok)).toHaveLength(1);
    expect(results.filter((m) => m === MSG.used)).toHaveLength(9);
  });

  it('o mesmo, por HTTP', async () => {
    const ev = await mkEvent(orgAId);
    const code = await mkTicket(ev);
    const res = await Promise.all(Array.from({ length: 10 }, () => post(orgA, ev, code)));
    expect(res.filter((r) => r.body.includes(MSG.ok))).toHaveLength(1);
    expect(res.filter((r) => r.body.includes(MSG.used))).toHaveLength(9);
  });
});

describe('posse e papéis (X-5)', () => {
  it('outro organizador e evento inexistente dão 404 iguais, sem dado e sem marca', async () => {
    const ev = await mkEvent(orgAId);
    const code = await mkTicket(ev);
    const foreign = await post(orgB, ev, code);
    const unknown = await post(orgB, 'evt_nao_existe', code);
    expect(foreign.statusCode).toBe(404);
    expect(unknown.statusCode).toBe(404);
    expect(foreign.body).toBe(unknown.body);
    expect(foreign.body).not.toContain(code);
    expect(foreign.body).not.toContain('Check-in');
    expect(await checkedIn(code)).toBeNull();
  });

  it('checkIn de outro organizador não marca nada', async () => {
    const ev = await mkEvent(orgAId);
    const code = await mkTicket(ev);
    expect(await checkIn(pool, orgBId, ev, code, NOW)).toBe(MSG.invalid);
    expect(await checkedIn(code)).toBeNull();
  });

  it('visitante vai para /entrar e participante recebe 403', async () => {
    const ev = await mkEvent(orgAId);
    const code = await mkTicket(ev);
    const visitor = await post(undefined, ev, code);
    expect(visitor.statusCode).toBe(302);
    expect(visitor.headers.location).toBe('/entrar');
    expect((await post(participant, ev, code)).statusCode).toBe(403);
    expect(await checkedIn(code)).toBeNull();
  });
});

describe('página de gestão', () => {
  it('tem a seção de check-in com formulário, inclusive em evento cancelado', async () => {
    const ev = await mkEvent(orgAId);
    await pool.query('UPDATE events SET cancelled_at = now() WHERE id = $1', [ev]);
    const res = await app.inject({ url: `/organizador/eventos/${ev}`, cookies: { session: orgA } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('data-section="checkin"');
    expect(res.body).toContain(`action="/organizador/eventos/${ev}/checkin"`);
    expect(res.body).toContain('name="code"');
  });

  it('escapa o código digitado e o nome do evento', async () => {
    const ev = await mkEvent(orgAId);
    const res = await post(orgA, ev, '<script>alert(1)</script>');
    expect(res.body).toContain(MSG.invalid);
    expect(res.body).not.toContain('<script>alert(1)</script>');
    expect(res.body).toContain('&lt;script&gt;');
    expect(res.body).not.toContain('Show <b>Check-in</b>');
  });
});
