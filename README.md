# Catraca

Venda de ingressos para eventos pequenos: organizadores criam, publicam, editam e cancelam
eventos; participantes compram pela vitrine; parceiros compram e consultam pela API; o
organizador confere ingressos no check-in e acompanha um painel com seis números.

## Como rodar

Pré-requisitos: Linux ou macOS, Docker com Compose v2, Git e Node LTS (Node 24; só é preciso fora
do Docker, para `npm ci` e os comandos de `package.json`; os scripts abaixo rodam tudo em
containers).

```bash
./scripts/up.sh     # sobe app e banco, migra, carrega a seed e espera ficar saudável
./scripts/down.sh   # derruba tudo que up.sh iniciou (os dados ficam no volume)
./scripts/gates.sh  # tipos, lint e testes em containers descartáveis
./scripts/flow.sh   # Fluxo do avaliador (passos 2 a 16) contra a pilha no ar
```

`flow.sh` usa só `bash` e `curl` (mais `grep`, `sed`, `awk`, `sort`, `xargs` e `paste`), imprime
uma linha `PASS` ou `FAIL` por verificação e sai com código diferente de zero na primeira falha.
Leva de 2 a 3 minutos, porque respeita as esperas reais dos cartões lentos (30 s e 45 s a partir
das compras T2 e T5). Cada execução usa nomes de evento e e-mails únicos, então pode rodar de novo
no mesmo banco. `WEB`, `API` e `KEY` mudam o alvo (padrões: `http://localhost:3000` e a chave de
parceiro abaixo).

Para uma pilha paralela, sem tocar na principal, troque o nome do projeto e a porta (o padrão é o
projeto `catraca` na porta 3000):

```bash
export COMPOSE_PROJECT_NAME=catraca-b CATRACA_PORT=3300
./scripts/up.sh
WEB=http://localhost:3300 API=http://localhost:3300 ./scripts/flow.sh
./scripts/down.sh
```

## Endereços

- Produto (`$WEB`): http://localhost:3000
- API de parceiros (`$API`): http://localhost:3000, com autenticação por `X-Api-Key` e três rotas:
  - `GET /api/partner/events`: eventos publicados e não cancelados;
  - `POST /api/partner/events/:id/purchases`: compra (corpo `{"buyerEmail", "cardNumber"}`);
  - `GET /api/partner/tickets/:ticketId`: consulta de um ingresso.

## Credenciais

Valores fictícios, só para desenvolvimento local. Vêm de `src/db/seed.ts` e de `compose.yaml`.

| Conta | E-mail | Senha |
|---|---|---|
| Organizador A | `org-a@catraca.test` | `catraca123` |
| Organizador B | `org-b@catraca.test` | `catraca123` |
| Participante da seed | `participante@catraca.test` | `catraca123` |

Chave de parceiro (`$KEY`, cabeçalho `X-Api-Key`): `catraca-partner-dev-key`

Cartões do gateway simulado (decidido pelos 4 últimos dígitos, em `src/tickets/gateway.ts`):
`0001` aprova em 2 a 4 s; `0002` (e qualquer outro final) recusa em 2 a 4 s; `0003` aprova e
`0004` recusa depois de 31 a 39 s.

## Mapa dos artefatos

- PRD: [`docs/PRD.md`](docs/PRD.md)
- Desenho e plano do projeto: [`docs/superpowers/specs/2026-12-16-catraca-design.md`](docs/superpowers/specs/2026-12-16-catraca-design.md)
  e [`docs/superpowers/plans/2026-12-16-catraca.md`](docs/superpowers/plans/2026-12-16-catraca.md)
- Arquivo de estado: [`docs/state.json`](docs/state.json) (cada feature com status e caminho do
  relatório mais recente)
- Guia para agentes: [`AGENTS.md`](AGENTS.md) (comandos, regras e mapa); [`CLAUDE.md`](CLAUDE.md) aponta para ele
- Fluxo do avaliador executável: [`scripts/flow.sh`](scripts/flow.sh)

| Feature | Spec | Plano | Contrato | Relatórios | Último relatório (`docs/state.json`) |
|---|---|---|---|---|---|
| F01 base | [spec](docs/features/F01-base/spec.md) | [plano](docs/features/F01-base/plan.md) | [contrato](docs/features/F01-base/contract.md) | [`F01-base/evaluations/`](docs/features/F01-base/evaluations/) | [2026-12-16-2119](docs/features/F01-base/evaluations/2026-12-16-2119.md) |
| F02 eventos | [spec](docs/features/F02-eventos/spec.md) | [plano](docs/features/F02-eventos/plan.md) | [contrato](docs/features/F02-eventos/contract.md) | [`F02-eventos/evaluations/`](docs/features/F02-eventos/evaluations/) | [2026-12-16-2141](docs/features/F02-eventos/evaluations/2026-12-16-2141.md) |
| F03 compra | [spec](docs/features/F03-compra/spec.md) | [plano](docs/features/F03-compra/plan.md) | [contrato](docs/features/F03-compra/contract.md) | [`F03-compra/evaluations/`](docs/features/F03-compra/evaluations/) | [2026-12-16-2204](docs/features/F03-compra/evaluations/2026-12-16-2204.md) |
| F04 parceiros | [spec](docs/features/F04-parceiros/spec.md) | [plano](docs/features/F04-parceiros/plan.md) | [contrato](docs/features/F04-parceiros/contract.md) | [`F04-parceiros/evaluations/`](docs/features/F04-parceiros/evaluations/) | [2026-12-16-2235](docs/features/F04-parceiros/evaluations/2026-12-16-2235.md) |
| F05 check-in | [spec](docs/features/F05-checkin/spec.md) | [plano](docs/features/F05-checkin/plan.md) | [contrato](docs/features/F05-checkin/contract.md) | [`F05-checkin/evaluations/`](docs/features/F05-checkin/evaluations/) | [2026-12-16-2221](docs/features/F05-checkin/evaluations/2026-12-16-2221.md) |
| F06 cancelamento | [spec](docs/features/F06-cancelamento/spec.md) | [plano](docs/features/F06-cancelamento/plan.md) | [contrato](docs/features/F06-cancelamento/contract.md) | [`F06-cancelamento/evaluations/`](docs/features/F06-cancelamento/evaluations/) | [2026-12-16-2234](docs/features/F06-cancelamento/evaluations/2026-12-16-2234.md) |
| F07 painel | [spec](docs/features/F07-painel/spec.md) | [plano](docs/features/F07-painel/plan.md) | [contrato](docs/features/F07-painel/contract.md) | [`F07-painel/evaluations/`](docs/features/F07-painel/evaluations/) | [2026-12-16-2256](docs/features/F07-painel/evaluations/2026-12-16-2256.md) |

A F02 tem dois relatórios (o primeiro reprovou, o segundo aprovou); as demais têm um cada.

### Pull requests

Wave paralela (F04, F05 e F06, três branches e três worktrees ao mesmo tempo). Horários de commit
em UTC, de `gh pr view N --json commits`:

| PR | Feature | Primeiro commit | Último commit | Merge |
|---|---|---|---|---|
| [PR 1](https://github.com/ricgavira/catraca/pull/1) | F05 check-in | 2026-12-17 02:15:11 | 2026-12-17 02:22:15 | 02:36:44 |
| [PR 2](https://github.com/ricgavira/catraca/pull/2) | F06 cancelamento | 2026-12-17 02:15:42 | 2026-12-17 02:35:33 | 02:36:52 |
| [PR 3](https://github.com/ricgavira/catraca/pull/3) | F04 API de parceiros | 2026-12-17 02:16:53 | 2026-12-17 02:36:10 | 02:37:00 |

O primeiro commit de cada PR é anterior ao último commit dos outros dois: F05 começa às 02:15:11,
antes do fim de F06 (02:35:33) e de F04 (02:36:10); F06 às 02:15:42, antes do fim de F05 (02:22:15);
F04 às 02:16:53, também antes do fim de F05.

Depois da wave:

- [PR 4](https://github.com/ricgavira/catraca/pull/4): F07 painel do evento.
- [PR 5](https://github.com/ricgavira/catraca/pull/5): fluxo do avaliador (`scripts/flow.sh`) e este README.

## Decisões

**Stack.** TypeScript em Node 24, Fastify, PostgreSQL 16 e páginas renderizadas no servidor (Eta),
em um único container de aplicação mais o banco, sobe com `docker compose`. Um único serviço
atende vitrine, área do organizador e API de parceiros, então não há segundo processo para
coordenar. O PostgreSQL dá transações, travas de linha e `UPDATE` em lote, que é o que as regras
de vagas e de cancelamento pedem; o acesso é SQL direto com `pg`, sem ORM, para a trava ficar
visível no código. Páginas no servidor evitam um segundo projeto de front-end, e o critério de
aceite não avalia design. Dinheiro em centavos inteiros; fuso `America/Sao_Paulo`.

**R07 (nunca vender além da lotação) sob concorrência.** A compra (`src/tickets/purchase.ts`) abre
uma transação e lê o evento com `SELECT ... FOR UPDATE` (`lockEvent`, em `src/events/service.ts`)
antes de contar. Compras simultâneas do mesmo evento se enfileiram nessa trava, e cada uma conta
as anteriores já gravadas. A contagem de vagas ocupadas é de ingressos `pending` mais `confirmed`
(`occupiedSeats`); não existe contador de vagas, então não há o que dessincronizar, e recusa ou
cancelamento liberam a vaga só por mudarem o status. Editar a lotação e cancelar usam a mesma
trava. Vitrine e API chamam o mesmo serviço de compra. Contra alternativas: contador com
atualização condicional pode divergir do estado dos ingressos, e isolamento serializável exigiria
repetir transações em toda compra.
Como foi provado: `test/tickets/purchase.test.ts` dispara 30 compras para 5 vagas em 10 eventos
novos seguidos (5 sucessos e 25 `sold_out` em cada) e testa que a compra que esperava a trava
conta depois do commit de quem a segurava; `test/partner/partner-purchase-burst.test.ts` repete a
rajada de 30 compras HTTP para 5 vagas em 6 eventos novos (5 respostas 202 e 25 respostas 409 com
`sold_out`); e `scripts/flow.sh` repete a mesma rajada com `curl` em dois eventos novos (passo 15)
a cada execução. Nas execuções de validação do `flow.sh` o resultado foi sempre 5 e 25.

**Resposta assíncrona do gateway.** Na compra, `simulateGateway` (`src/tickets/gateway.ts`) decide
pelos 4 últimos dígitos do cartão o resultado (`approved` ou `declined`) e o atraso; o ingresso
nasce `pending` com `gateway_outcome` e `gateway_due_at` gravados (`src/db/migrations/001_init.sql`,
índice parcial `tickets_pending_due` sobre os pendentes). A resposta HTTP não espera o gateway.
Um processador em `src/server.ts` chama `gatewayTick` a cada 500 ms (`src/every.ts`, sem
sobreposição de execuções) e roda `settleDueTickets`: um único `UPDATE` em lote, que só toca
`status = 'pending' AND gateway_due_at <= agora`. Como tudo está no banco, nada se perde se o
servidor reinicia: ao subir, o processador encontra os ingressos vencidos (há teste com novo pool
sobre o mesmo banco). Como o `UPDATE` só vê pendentes, uma resposta tardia nunca altera um ingresso
já cancelado, estornado ou resolvido. O atraso real é o padrão; `GATEWAY_DELAY_SCALE` só encurta
os atrasos nos testes.

**Cancelamento (R11).** `cancelEvent` (`src/cancel/service.ts`) trava o evento, depois trava as
linhas dos ingressos pendentes e confirmados em ordem de `id` (`ORDER BY id ... FOR UPDATE`), para
não cruzar a ordem de travamento com o `UPDATE` em lote do processador, e então, na mesma
transação, marca `cancelled_at` no evento, converte confirmados em `refunded` e pendentes em
`cancelled`. Se o Postgres abortar por deadlock (`40P01`) ou falha de serialização (`40001`), a
transação é repetida, até 3 tentativas, com espera aleatória de 10 a 50 ms. Os testes
(`test/cancel/service.test.ts`) cobrem o retry simulado, um deadlock real determinístico entre o
cancelamento e outra transação, e o cancelamento concorrente com o processador, em que nenhum
ingresso termina `pending` ou `confirmed`. Evento cancelado já sai da vitrine e da API,
recusa edição e compra, e o check-in responde "Evento cancelado".

**Como a avaliação foi isolada de quem implementou.** Cada feature seguiu o ciclo: spec, plano e
contrato; implementação em branch própria (as da wave paralela em worktrees separados); gates;
avaliação. Cada avaliação foi feita por um subagente novo, de contexto vazio, que trabalhou só
com o contrato da feature, o PRD e o texto do enunciado, em clone limpo, com os comandos do README
e `curl`. Cada rodada gerou um relatório novo, commitado
em `docs/features/F0N-nome/evaluations/` com data, commit avaliado, ferramenta, modelo e veredito
por item com evidência; relatório commitado nunca é editado (`git log -- <relatório>` mostra um
único commit). Reprovação gera correção e outro relatório: a F02 foi reprovada uma vez
([2026-12-16-2133](docs/features/F02-eventos/evaluations/2026-12-16-2133.md), item 15: a saída do
`gates.sh` não listava os testes pelo nome), corrigida em `2b6a686` (reporter `verbose`) e aprovada
no relatório [2026-12-16-2141](docs/features/F02-eventos/evaluations/2026-12-16-2141.md). O arquivo
de estado `docs/state.json` só marca uma feature como `concluida` depois do relatório aprovado e
do merge. Por último, o Fluxo do avaliador completo, que é o que de fato cobra as features juntas,
roda por `scripts/flow.sh` contra uma pilha criada de um clone limpo (`up.sh`, `flow.sh`,
`gates.sh`, `down.sh`, `up.sh`).

Última execução dos gates: 20 arquivos de teste e 242 testes aprovados (`./scripts/gates.sh`).
