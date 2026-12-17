import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buy, cancelEvent, GOOD, KEY, newEvent, setup, teardown, ticketCount, type Ctx } from './support.js';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await setup();
});
beforeEach(async () => {
  await ctx.pool.query('DELETE FROM tickets; DELETE FROM events');
});
afterAll(() => teardown(ctx));

const INVALID = { error: 'invalid_request' };
const UNAVAILABLE = { error: 'event_not_available' };

describe('POST /api/partner/events/:eventId/purchases: sucesso', () => {
  it('202 com ticketId, code e pending; ingresso sem comprador e vaga ocupada', async () => {
    const id = await newEvent(ctx, { capacity: 2, priceCents: 12500 });
    const res = await buy(ctx, id, { buyerEmail: 'ana@example.com', cardNumber: '4000000000000004' });
    expect(res.statusCode).toBe(202);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['code', 'status', 'ticketId']);
    expect(body.status).toBe('pending');
    expect(body.ticketId).toMatch(/^tkt_/);
    expect(body.code).toMatch(/^[A-Z0-9]{8}$/);

    const { rows } = await ctx.pool.query(
      'SELECT buyer_user_id, buyer_email, price_cents, status, event_id, gateway_outcome FROM tickets WHERE id = $1',
      [body.ticketId],
    );
    expect(rows).toEqual([
      {
        buyer_user_id: null,
        buyer_email: 'ana@example.com',
        price_cents: 12500,
        status: 'pending',
        event_id: id,
        gateway_outcome: 'declined',
      },
    ]);
  });
});

describe('POST /api/partner/events/:eventId/purchases: 422 invalid_request', () => {
  const bad: Array<[string, unknown]> = [
    ['sem e-mail', { cardNumber: '4000000000000001' }],
    ['sem cartão', { buyerEmail: 'ana@example.com' }],
    ['e-mail sem arroba', { buyerEmail: 'semarroba', cardNumber: '4000000000000001' }],
    ['e-mail sem domínio', { buyerEmail: 'a@b', cardNumber: '4000000000000001' }],
    ['cartão curto', { ...GOOD, cardNumber: '123' }],
    ['cartão de 15 dígitos', { ...GOOD, cardNumber: '400000000000000' }],
    ['cartão de 17 dígitos', { ...GOOD, cardNumber: '40000000000000011' }],
    ['cartão com espaços', { ...GOOD, cardNumber: '4000 0000 0000 0001' }],
    ['cartão com hífens', { ...GOOD, cardNumber: '4000-0000-0000-0001' }],
    ['cartão com letras', { ...GOOD, cardNumber: 'abcdabcdabcdabcd' }],
    ['cartão número', { ...GOOD, cardNumber: 4000000000000001 }],
    ['e-mail número', { ...GOOD, buyerEmail: 5 }],
    ['campos nulos', { buyerEmail: null, cardNumber: null }],
    ['objeto vazio', {}],
    ['array', []],
    ['null', 'null'],
    ['número', '42'],
    ['string JSON', '"texto"'],
    ['JSON malformado', '{nao e json'],
    ['corpo vazio', ''],
  ];

  for (const [name, body] of bad) {
    it(`${name}: 422 e nenhum ingresso`, async () => {
      const id = await newEvent(ctx);
      const res = await buy(ctx, id, body);
      expect(res.statusCode).toBe(422);
      expect(res.json()).toEqual(INVALID);
      expect(await ticketCount(ctx)).toBe(0);
    });
  }

  it('sem content-type, com texto simples ou form: 422, nunca 400 ou 415', async () => {
    const id = await newEvent(ctx);
    const cases: Array<Record<string, string>> = [
      { 'x-api-key': KEY },
      { 'x-api-key': KEY, 'content-type': 'text/plain' },
      { 'x-api-key': KEY, 'content-type': 'application/x-www-form-urlencoded' },
      { 'x-api-key': KEY, 'content-type': 'application/xml' },
    ];
    for (const headers of cases) {
      const res = await buy(ctx, id, JSON.stringify(GOOD), headers);
      expect(res.statusCode, JSON.stringify(headers)).toBe(422);
      expect(res.json()).toEqual(INVALID);
    }
    expect(await ticketCount(ctx)).toBe(0);
  });
});

describe('POST /api/partner/events/:eventId/purchases: 404 e 409', () => {
  it('evento inexistente, id malformado, rascunho e cancelado dão 404 event_not_available', async () => {
    const draft = await newEvent(ctx, { publish: false });
    const cancelled = await newEvent(ctx);
    await cancelEvent(ctx, cancelled);
    for (const id of ['evt_inexistente', draft, cancelled, 'a%20b%27;--', '%00', 'x'.repeat(90)]) {
      const res = await buy(ctx, id, GOOD);
      expect(res.statusCode, id).toBe(404);
      expect(res.json()).toEqual(UNAVAILABLE);
    }
    expect(await ticketCount(ctx)).toBe(0);
  });

  it('sem vaga dá 409 sold_out', async () => {
    const id = await newEvent(ctx, { capacity: 1 });
    expect((await buy(ctx, id, GOOD)).statusCode).toBe(202);
    const res = await buy(ctx, id, GOOD);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'sold_out' });
    expect(await ticketCount(ctx)).toBe(1);
  });

  it('ordem: 422 antes de 404 e de 409; 404 antes de 409', async () => {
    const full = await newEvent(ctx, { capacity: 1 });
    await buy(ctx, full, GOOD);
    const badCard = { ...GOOD, cardNumber: '123' };
    expect((await buy(ctx, 'evt_inexistente', badCard)).statusCode).toBe(422);
    expect((await buy(ctx, full, badCard)).statusCode).toBe(422);
    expect((await buy(ctx, 'evt_inexistente', GOOD)).statusCode).toBe(404);
    expect((await buy(ctx, full, GOOD)).statusCode).toBe(409);
  });
});

describe('POST /api/partner/events/:eventId/purchases: e-mail e corpo que quebrariam o banco', () => {
  const emails: Array<[string, string]> = [
    ['NUL', 'a\u0000@b.com'],
    ['surrogate solto', 'a\ud800@b.com'],
    ['255 caracteres', `${'a'.repeat(243)}@example.com`],
  ];
  for (const [name, buyerEmail] of emails) {
    it(`e-mail com ${name} dá 422 em evento válido, sem 500`, async () => {
      const id = await newEvent(ctx);
      const res = await buy(ctx, id, { ...GOOD, buyerEmail });
      expect(res.statusCode).toBe(422);
      expect(res.json()).toEqual(INVALID);
      expect(await ticketCount(ctx)).toBe(0);
    });
  }

  it('e-mail de 254 caracteres ainda é aceito', async () => {
    const id = await newEvent(ctx);
    const res = await buy(ctx, id, { ...GOOD, buyerEmail: `${'a'.repeat(242)}@example.com` });
    expect(res.statusCode).toBe(202);
  });

  it('corpo acima do limite: 422 com chave, 401 sem chave', async () => {
    const id = await newEvent(ctx);
    const big = JSON.stringify({ ...GOOD, pad: 'x'.repeat(1_200_000) });
    const ok = await buy(ctx, id, big);
    expect(ok.statusCode).toBe(422);
    expect(ok.json()).toEqual(INVALID);
    const noKey = await buy(ctx, id, big, { 'content-type': 'application/json' });
    expect(noKey.statusCode).toBe(401);
    expect(noKey.json()).toEqual({ error: 'unauthorized' });
  });
});
