# Catraca: guia para agentes

MVP de venda de ingressos: Node 24, TypeScript, Fastify, Eta, PostgreSQL 16, Docker Compose.

## Comandos
| Comando | O que faz |
|---|---|
| `./scripts/up.sh` | sobe app e banco, migra, carrega a seed e espera ficar saudável (`http://localhost:3000`) |
| `./scripts/down.sh` | derruba tudo que `up.sh` iniciou; mantém o volume do banco |
| `./scripts/gates.sh` | tipos, lint e testes em containers descartáveis; não toca no ambiente no ar |

Fora de container: `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`. Os testes de banco
exigem `DATABASE_URL` apontando para um banco terminado em `_test` (o esquema é apagado).

## Regras do projeto
- A referência de comportamento é `docs/PRD.md` (regras R01 a R13). Esquema, assinaturas e rotas
  são os de "Contratos entre features" do plano.
- TDD: teste que falha, implementação mínima, teste verde, commit.
- SQL direto com `pg`; transações com `tx`. Mudança de esquema é um novo arquivo em
  `src/db/migrations/`, nunca uma edição de migração já aplicada.
- Dinheiro em centavos inteiros. Fuso `America/Sao_Paulo`.
- Cada feature preenche o próprio plugin (`src/<feature>/routes.ts`), já registrado em
  `src/app.ts`, e usa a própria pasta em `views/`. O processador do gateway é
  `src/tickets/tick.ts`.
- Páginas com `reply.view(nome, dados)`. Use `<%= %>` (escapado); `<%~ %>` só para `it.body` e
  `include`.
- Rotas de organizador usam `preHandler: requireRole('organizer')`.
- Modo padrão sem chave real; `GATEWAY_DELAY_SCALE` só muda em testes.
- Ciclo por feature: spec, plano e contrato, implementação, gates, avaliação por outro agente.
  Relatórios commitados nunca são editados. O enunciado em PDF não é commitado.

## Mapa dos artefatos
| Artefato | Caminho |
|---|---|
| PRD | `docs/PRD.md` |
| Desenho | `docs/superpowers/specs/2026-12-16-catraca-design.md` |
| Plano do projeto | `docs/superpowers/plans/2026-12-16-catraca.md` |
| Spec, plano e contrato de cada feature | `docs/features/F0N-nome/{spec,plan,contract}.md` |
| Relatórios de avaliação | `docs/features/F0N-nome/evaluations/` |
| Arquivo de estado | `docs/state.json` |
| Como rodar e credenciais | `README.md` |
| Código e testes | `src/`, `views/`, `test/` |
| Harness | `scripts/`, `compose.yaml`, `compose.gates.yaml`, `Dockerfile` |
