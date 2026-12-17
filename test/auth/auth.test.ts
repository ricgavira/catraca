import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from '../../src/db/seed.js';
import { testApp, testPool } from '../helpers.js';

let pool: Pool;
let app: FastifyInstance;
beforeAll(async () => {
  pool = await testPool();
  await seed(pool);
  app = testApp(pool);
});
afterAll(async () => {
  await app?.close();
  await pool?.end();
});

function post(url: string, fields: Record<string, string> = {}, session?: string) {
  return app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    cookies: session ? { session } : {},
    payload: new URLSearchParams(fields).toString(),
  });
}

function get(url: string, session?: string) {
  return app.inject({ method: 'GET', url, cookies: session ? { session } : {} });
}

const sessionOf = (res: Awaited<ReturnType<typeof post>>) =>
  res.cookies.find((c) => c.name === 'session');

async function signIn(email: string): Promise<string> {
  const res = await post('/entrar', { email, password: 'catraca123' });
  return sessionOf(res)!.value;
}

const count = async (table: 'users' | 'sessions') =>
  Number((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count);

describe('cadastro', () => {
  const ana = { name: 'Ana', email: 'ana@example.com', password: 'segredo1' };

  it('os formulários de cadastro e de entrada respondem', async () => {
    expect((await get('/cadastro')).body).toContain('action="/cadastro"');
    expect((await get('/entrar')).body).toContain('action="/entrar"');
  });

  it('cria um participante e já inicia a sessão', async () => {
    const res = await post('/cadastro', ana);

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
    const cookie = sessionOf(res)!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect((await get('/', cookie.value)).body).toContain('Ana');
    const { rows } = await pool.query('SELECT role, password_hash FROM users WHERE email = $1', [
      ana.email,
    ]);
    expect(rows[0].role).toBe('participant');
    expect(rows[0].password_hash).not.toContain(ana.password);
  });

  it('cadastro com e-mail repetido é rejeitado', async () => {
    const before = await count('users');

    const res = await post('/cadastro', { ...ana, email: '  ANA@Example.com ' });

    expect(res.statusCode).toBe(409);
    expect(res.body).toContain('E-mail já cadastrado');
    expect(sessionOf(res)).toBeUndefined();
    expect(await count('users')).toBe(before);
  });

  it.each([
    ['sem nome', { name: ' ', email: 'b@example.com', password: 'x' }],
    ['com e-mail mal formado', { name: 'B', email: 'b', password: 'x' }],
    ['sem senha', { name: 'B', email: 'b@example.com', password: '' }],
  ])('cadastro %s é rejeitado', async (_caso, fields) => {
    const before = await count('users');

    const res = await post('/cadastro', fields);

    expect(res.statusCode).toBe(422);
    expect(await count('users')).toBe(before);
  });

  it('escapa o nome nas páginas', async () => {
    const res = await post('/cadastro', {
      name: '<script>alert(1)</script>',
      email: 'xss@example.com',
      password: 'x',
    });

    const page = await get('/', sessionOf(res)!.value);

    expect(page.body).not.toContain('<script>alert(1)');
    expect(page.body).toContain('&lt;script&gt;');
  });
});

describe('entrar e sair', () => {
  it('entrar com senha errada não cria sessão', async () => {
    const before = await count('sessions');

    const res = await post('/entrar', { email: 'org-a@catraca.test', password: 'errada' });

    expect(res.statusCode).toBe(401);
    expect(res.body).toContain('E-mail ou senha inválidos');
    expect(sessionOf(res)).toBeUndefined();
    expect(await count('sessions')).toBe(before);
  });

  it('e-mail desconhecido não cria sessão', async () => {
    const res = await post('/entrar', { email: 'ninguem@example.com', password: 'catraca123' });

    expect(res.statusCode).toBe(401);
    expect(sessionOf(res)).toBeUndefined();
  });

  it.each([
    ['org-a@catraca.test', '/organizador'],
    ['org-b@catraca.test', '/organizador'],
    ['participante@catraca.test', '/'],
  ])('a conta %s da seed entra e vai para %s', async (email, location) => {
    const res = await post('/entrar', { email, password: 'catraca123' });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(location);
    expect(sessionOf(res)?.value).toBeTruthy();
  });

  it('sair apaga a sessão no servidor e o cookie', async () => {
    const session = await signIn('participante@catraca.test');

    const res = await post('/sair', {}, session);

    expect(res.statusCode).toBe(302);
    expect(sessionOf(res)?.value).toBe('');
    expect((await get('/organizador', session)).headers.location).toBe('/entrar');
  });

  it('sessão vencida não vale', async () => {
    const session = await signIn('org-a@catraca.test');
    const later = testApp(pool, { now: () => new Date(Date.now() + 8 * 24 * 3600 * 1000) });

    const res = await later.inject({ url: '/organizador', cookies: { session } });
    await later.close();

    expect(res.headers.location).toBe('/entrar');
  });
});

describe('GET /organizador', () => {
  it('visitante é redirecionado para /entrar', async () => {
    const res = await get('/organizador');

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/entrar');
  });

  it('participante recebe 403', async () => {
    const res = await get('/organizador', await signIn('participante@catraca.test'));

    expect(res.statusCode).toBe(403);
  });

  it('organizador acessa', async () => {
    const res = await get('/organizador', await signIn('org-a@catraca.test'));

    expect(res.statusCode).toBe(200);
  });
});

describe('saúde', () => {
  it('GET /health confirma o banco', async () => {
    expect((await get('/health')).json()).toEqual({ status: 'ok' });
  });
});
