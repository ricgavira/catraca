# Catraca: guia para agentes

MVP de venda de ingressos: Node 24, TypeScript, Fastify, Eta, PostgreSQL 16, Docker Compose.

## Comandos
| Comando | O que faz |
|---|---|
| `./scripts/up.sh` | sobe app e banco, migra, carrega a seed e espera ficar saudável (`http://localhost:3000`) |
| `./scripts/down.sh` | derruba tudo que `up.sh` iniciou; mantém o volume do banco |
| `./scripts/gates.sh` | tipos, lint e testes em containers descartáveis; não toca no ambiente no ar |
| `./scripts/flow.sh` | Fluxo do avaliador (passos 2 a 16 do enunciado) contra uma pilha já no ar, só com `curl`; usa `WEB`, `API` e `KEY` (padrões: `http://localhost:3000` e a chave do README); leva de 2 a 3 minutos e pode rodar de novo no mesmo banco |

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

## Página de gestão do evento: seções das features (F05, F06, F07)
`/organizador/eventos/:id` é da F02. As features seguintes **não editam arquivo da F02**: cada
uma registra a própria seção, no próprio plugin (`src/<feature>/routes.ts`):

```ts
app.manageSections.register({
  id: 'checkin',            // único; vira <section data-section="checkin">
  order: 100,               // crescente; reservados: check-in 100, cancelamento 200, painel 300
  async render({ event, organizer, req }) {   // ctx: EventRow, User do organizador, FastifyRequest
    return `<h2>Check-in</h2><p>${escapeHtml(event.name)}</p>`;   // string de HTML
  },
});
```
- `app.manageSections` é decorado na raiz em `buildApp`, antes dos plugins. Tipos em
  `src/events/sections.ts` (`ManageSection`, `ManageContext`). `id` repetido lança erro.
- A página renderiza as seções em ordem, **depois** de confirmar que o evento é do organizador
  logado (404 antes de qualquer `render`; visitante e participante nem chegam lá).
- O HTML devolvido é **confiável**: a página não o escapa de novo. Escape tudo que vier de
  usuário (nome do evento, código digitado, e-mail) com `escapeHtml` de `src/events/format.ts`;
  nunca concatene texto cru.
- Uma seção que lança erro derruba a página com 500 (não sai HTML pela metade).
- As ações da feature são rotas próprias `POST /organizador/eventos/:id/<ação>` (`/checkin`,
  `/cancelar`), com `preHandler: requireRole('organizer')` e `getOwnedEvent(pool, req.user!.id,
  id)`: nulo é 404. Operações que contam ou mudam vagas usam `tx` e `lockEvent`.
- Cancelamento (F06) só preenche `events.cancelled_at`: `updateEvent` e `publishEvent` já
  recusam evento cancelado (409), e `availableSeats` já devolve 0.
- Dinheiro na tela: `formatBRL(cents)` de `src/events/format.ts` (`R$ 350,00`, espaço comum);
  datas: `formatDateTime`. Funções de vagas e posse: `src/events/service.ts`.

## Mapa dos artefatos
| Artefato | Caminho |
|---|---|
| PRD | `docs/PRD.md` |
| Desenho | `docs/superpowers/specs/2026-12-16-catraca-design.md` |
| Plano do projeto | `docs/superpowers/plans/2026-12-16-catraca.md` |
| Spec, plano e contrato de cada feature | `docs/features/F0N-nome/{spec,plan,contract}.md` |
| Relatórios de avaliação | `docs/features/F0N-nome/evaluations/` |
| Arquivo de estado (feature, status e caminho do relatório mais recente) | `docs/state.json` |
| Como rodar, endereços, credenciais, PRs e decisões | `README.md` |
| Fluxo do avaliador executável | `scripts/flow.sh` |
| Código e testes | `src/`, `views/`, `test/` |
| Harness | `scripts/`, `compose.yaml`, `compose.gates.yaml`, `Dockerfile` |

## Rodar várias pilhas ao mesmo tempo (worktrees em paralelo)

Cada worktree usa um nome de projeto e uma porta próprios para não colidir:

```bash
COMPOSE_PROJECT_NAME=catraca-f04 CATRACA_PORT=3104 ./scripts/up.sh
COMPOSE_PROJECT_NAME=catraca-f04 CATRACA_PORT=3104 ./scripts/down.sh
```

O padrão (sem variáveis) continua sendo o projeto `catraca` na porta 3000, que é o que o avaliador usa.
`gates.sh` já é isolado por processo e pode rodar em paralelo.
