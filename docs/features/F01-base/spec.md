# F01: base, harness, contas e seed (spec)

## Escopo
Servidor, banco com o esquema completo, contas (cadastro, entrar, sair), papéis, seed e os
comandos `up.sh`, `down.sh` e `gates.sh`. Regras: R13 (login e papéis). Eventos, compra, API,
check-in, cancelamento e painel ficam para F02 a F07.

## Decisões

### Stack
- Node 24 LTS, TypeScript (ESM, `NodeNext`), Fastify 5, Eta com escape automático, `pg` com SQL
  direto, Vitest, ESLint, PostgreSQL 16, Docker Compose. Versões fixadas em `package-lock.json`.
- TypeScript fica na série 6 porque o `typescript-eslint` atual ainda não aceita a 7.

### Aplicação
- `buildApp({ pool, now, random, delayScale, partnerKey })` monta o Fastify sem abrir porta.
  Os testes usam `app.inject` e injetam relógio e sorteio.
- `src/app.ts` já registra um plugin por feature (`events`, `tickets`, `partner` em
  `/api/partner`, `checkin`, `cancel`, `dashboard`). As features seguintes preenchem o próprio
  plugin sem editar `app.ts`.
- `src/server.ts` migra, roda a seed, sobe o servidor e chama `gatewayTick`
  (`src/tickets/tick.ts`) a cada 500 ms, sem sobrepor execuções. A F03 preenche o `tick`.
- `/` e `/organizador` são páginas provisórias no plugin de eventos; a F02 as substitui.

### Banco
- `src/db/migrations/001_init.sql` cria o esquema completo do plano, com chaves estrangeiras e
  `CHECK` de papel, status, lotação, preço e formato do código.
- Migrações rodam na subida, protegidas por trava consultiva e registradas em
  `schema_migrations`.
- Fuso `America/Sao_Paulo` na aplicação e no banco.

### Contas e sessão
- Senha com `scrypt` e sal aleatório (`sal:hash`), comparada em tempo constante.
- E-mail sem espaços nas pontas e em minúsculas; repetido é rejeitado pela restrição única.
- Cadastro cria sempre participante e já inicia a sessão. Nome, e-mail e senha são obrigatórios.
- Sessão: token aleatório de 32 bytes em cookie `session` (`HttpOnly`, `SameSite=Lax`, 7 dias) e
  linha em `sessions`. Sair apaga a linha e o cookie.
- `requireRole`: visitante é redirecionado (302) para `/entrar`; papel errado recebe 403.

### Seed
- `org-a@catraca.test` e `org-b@catraca.test` (organizadores) e `participante@catraca.test`,
  todos com a senha `catraca123`. `INSERT ... ON CONFLICT DO NOTHING`: rodar de novo não falha.
- Chave de parceiro: `catraca-partner-dev-key` (variável `PARTNER_API_KEY`).

### Harness
- `up.sh`: `docker compose up -d --build --wait`. O app só fica saudável quando `/health`
  alcança o banco, e só escuta depois de migrar e semear. Porta `127.0.0.1:3000`; o banco não
  publica porta.
- `down.sh`: `docker compose down`, mantendo o volume do banco.
- `gates.sh`: projeto Compose próprio (`catraca-gates-<pid>`), banco temporário em memória, sem
  portas publicadas; roda tipos, lint e testes em container e remove tudo com `trap`.
