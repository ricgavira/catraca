# F02: eventos, vitrine e gestão (spec)

## Escopo
Organizador cria, edita e publica eventos; a vitrine em `/` mostra os eventos à venda; cada
evento tem a página de gestão `/organizador/eventos/:id`. Regras: R01 a R04 e R13. A compra
(botão, formulário) é da F03; check-in, cancelamento e painel são F05, F06 e F07, que só
acrescentam seções à página de gestão (ver "Ponto de extensão").

## Decisões

### Formulário e validação (R01)
- Campos: `name`, `startsAt` (`datetime-local`), `venue`, `capacity`, `price`. Nome e local
  sem espaços nas pontas e obrigatórios.
- `startsAt` é lido como horário de `America/Sao_Paulo` (offset fixo `-03:00`, sem horário de
  verão desde 2019) e guardado em `timestamptz`. Data impossível (31/02) é rejeitada. Tem de
  ser posterior a `deps.now()`, ao criar **e** ao editar. Publicar não valida de novo.
- `capacity`: inteiro de 1 a 7 dígitos, `>= 1`. `1.5`, `0`, `-1`, `abc` e vazio são rejeitados.
- `price`: reais com vírgula ou ponto e no máximo duas casas (`100,00`, `100.5`, `100`).
  Convertido em centavos por aritmética inteira (`100,00` vira `10000`). `0`, `0,00`, negativo,
  mais de duas casas e texto são rejeitados. Sem separador de milhar.
- Rejeição: HTTP 422, o formulário volta com o que foi digitado e uma lista de mensagens;
  nada é gravado.

### Valores e datas na interface
- Preço sempre em reais com vírgula (`R$ 1.234,56`, espaço comum). Guardado em centavos.
- Datas em `dd/mm/aaaa hh:mm`, fuso de São Paulo. `formatBRL` (centavos para texto) fica em
  `src/events/format.ts` para a F07 reutilizar.

### Rascunho, publicação e vitrine (R02)
- Evento nasce rascunho (`published_at` nulo). Publicar é idempotente e não tem volta.
- `listOnSale`: publicados e não cancelados, por data de início, com `availableSeats`. Evento
  sem vaga continua listado com `availableSeats = 0`; a vitrine escreve `Ingressos esgotados`
  só nesse caso. Sem eventos: `Nenhum evento à venda`. A vitrine não tem botão de compra (F03).

### Lotação e preço (R03, R05)
- `lockEvent` (`SELECT ... FOR UPDATE`), `occupiedSeats` (pendentes + confirmados, contados dos
  ingressos), `availableSeats` (0 se cancelado). Não há contador guardado.
- `updateEvent` abre transação, trava o evento **antes** de contar e rejeita lotação menor que as
  vagas ocupadas; aumento é aceito. Preço novo só vale para compras futuras (o ingresso guarda
  o preço da compra, F03).
- Evento cancelado (`cancelled_at` preenchido) não é editável nem publicável: `updateEvent` e
  `publishEvent` respondem `cancelled` (HTTP 409). A F06 só preenche `cancelled_at`.

### Posse e papéis (R13)
- Todas as rotas de organizador usam `requireRole('organizer')`: visitante vai para `/entrar`,
  participante recebe 403.
- Evento inexistente ou de outro organizador responde 404 com página de erro genérica, sem o
  nome do evento, **antes** de qualquer seção da página renderizar. Vale para GET e POST.

### Ponto de extensão: seções da página de gestão (R04)
F05, F06 e F07 acrescentam a sua seção sem editar arquivo da F02.
- `app.manageSections` é decorado na raiz do Fastify em `buildApp`, antes dos plugins de feature.
  Contrato em `src/events/sections.ts`:
  `register({ id, order, render(ctx) => Promise<string> })`, com
  `ctx = { event: EventRow, organizer: User, req: FastifyRequest }`.
- A página renderiza as seções registradas em ordem crescente de `order` (empate: por `id`),
  cada uma dentro de `<section data-section="<id>">`. O HTML devolvido é **confiável**: a
  própria feature escapa o que vier de usuário (por exemplo com um template Eta de `<%= %>`).
- Ordens reservadas: check-in 100, cancelamento 200, painel 300. `id` repetido é erro.
- Cada feature registra as próprias rotas `POST /organizador/eventos/:id/...` no próprio
  plugin, com `requireRole('organizer')` e `getOwnedEvent` (404 se nulo).

### Páginas
| Rota | O que faz |
|---|---|
| `GET /` | vitrine |
| `GET /organizador` | lista os eventos do organizador (todos os estados) e o link para criar |
| `GET/POST /organizador/eventos/novo` | formulário e criação; sucesso redireciona (302) para a página do evento |
| `GET /organizador/eventos/:id` | gestão: dados, estado, formulário de edição, botão publicar, seções |
| `POST /organizador/eventos/:id/editar` | edita; 302 para a página, 422 com erros, 409 se cancelado |
| `POST /organizador/eventos/:id/publicar` | publica; 302, 409 se cancelado |
