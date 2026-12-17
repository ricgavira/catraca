# F04: API de parceiros

Cobre o contrato fixo "API de parceiros" do enunciado, R02 e R07 pela API, e os critérios
F04-AC1 a F04-AC5 e X-3 e X-4 do PRD. Consome `listOnSale` (F02) e `purchase` (F03); não duplica
regra de vagas.

## Rotas (`/api/partner`, plugin `src/partner/routes.ts`)

| Rota | Sucesso | Erros |
|---|---|---|
| `GET /events` | 200, lista `[{id, name, startsAt, priceCents, availableSeats}]` | 401 |
| `POST /events/:eventId/purchases` | 202 `{ticketId, code, status:"pending"}` | 401, 422, 404, 409 |
| `GET /tickets/:ticketId` | 200 `{ticketId, code, eventId, status, checkedIn}` | 401, 404 |

Corpo da compra: `{ "buyerEmail": "...", "cardNumber": "..." }`.

## Regras

- **Chave primeiro.** Um hook `onRequest` do plugin compara `X-Api-Key` com
  `app.deps.partnerKey`. Ausente ou diferente: 401 `{"error":"unauthorized"}`, antes de ler o
  corpo; vale para corpo malformado ou não JSON.
- **Corpo próprio.** O plugin troca o parser de corpo: aceita qualquer content-type (inclusive
  ausente) e tenta ler JSON; o que não for um objeto JSON vira `invalid_request`, nunca o 400/415
  padrão do Fastify. Falha do parser e erros de corpo viram 422 `{"error":"invalid_request"}` (a
  chave já passou).
- **Ordem dos erros da compra** (depois da chave): 422 `invalid_request` (campo faltando ou de
  tipo errado, e-mail mal formado, cartão sem 16 dígitos), 404 `event_not_available` (evento
  inexistente, rascunho ou cancelado, inclusive id malformado), 409 `sold_out`. É a ordem de
  `purchase`; a rota só mapeia o resultado.
- **Cartão sem limpeza.** `cardNumber` vai a `purchase` exatamente como veio (`"4000 0000 ..."`
  é 422). Valor que não é string: 422.
- **Comprador.** `buyerUserId` é `null` nas compras da API. O ingresso vale para lotação,
  painel, check-in e cancelamento como o da vitrine.
- **Listagem.** `listOnSale` (publicados e não cancelados; esgotado fica, com 0), `startsAt` em
  ISO com `-03:00` (America/Sao_Paulo, sem fração de segundo).
- **Consulta.** Lê `tickets` por id, de qualquer canal; `checkedIn` é `checked_in_at IS NOT NULL`.
  `status` é o do banco (`pending`, `confirmed`, `declined`, `cancelled`, `refunded`). Id
  desconhecido: 404 `{"error":"ticket_not_found"}`.

## Erros inesperados e corpo

- `buyerEmail` com NUL, texto mal formado (surrogate solto) ou mais de 254 caracteres: 422
  `invalid_request`, antes de `purchase`.
- O plugin tem `setErrorHandler` próprio: falha inesperada é 500 `{"error":"internal_error"}`
  (sem mensagem nem stack; o detalhe vai para o log); erro 4xx do Fastify, como corpo acima do
  limite (413), é 422 `invalid_request`. A chave (401) continua vindo primeiro.

## Limites conhecidos

- Só o corpo com `Content-Type: application/json` (e variantes `+json`) é lido; outro tipo ou
  nenhum, mesmo com JSON válido, é 422 `invalid_request`.
- Percent-encoding inválido no caminho (`%E0%A4%A`) e ids com mais de 100 caracteres são
  recusados pelo roteador do Fastify (400 e 414) antes do plugin; mudar isso exigiria opções
  do Fastify em `src/app.ts` (F01), fora desta feature.

## Fora do escopo

Nenhuma escrita fora de `src/partner/**`, `test/partner/**` e esta pasta. Sem migração.
