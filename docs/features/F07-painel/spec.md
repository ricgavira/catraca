# F07: painel do evento (spec)

## Escopo
O organizador dono vê, na página de gestão do evento, os seis números do painel (R12). É a
feature de integração: o painel só fecha se vitrine (F03), API de parceiros (F04), check-in
(F05) e cancelamento (F06) mexerem nos mesmos ingressos de forma coerente. Regras: R12 (definições),
R04 (painel na página de gestão) e R13 (só o dono). Critérios: F07-AC1 a AC3 e cruzados X-9
(F04→F07), X-10 (F05→F07), X-11 (F06→F07), X-12 (F06→F05) e X-13 (F06→F04) do PRD.

## Decisões

### Definições (R12), por ingresso do evento
| Número | Definição |
|---|---|
| Confirmados | status `confirmed`, inclusive os que já fizeram check-in |
| Pendentes | status `pending` |
| Check-ins | status `confirmed` **e** `checked_in_at` não nulo |
| Vagas disponíveis | `availableSeats(event, occupiedSeats)` da F02: lotação menos (pendentes + confirmados), nunca negativo; `0` se cancelado |
| Receita | soma de `tickets.price_cents` dos confirmados (preço de cada compra, não o atual do evento) |
| Estornados | status `refunded` |

Consequências: um ingresso estornado que entrou antes do cancelamento **não** conta em Check-ins
(deixou de ser confirmado). Recusados e cancelados não aparecem em nenhum número. Vendas da
vitrine e da API moram na mesma tabela e somam juntas (X-9).

### `eventDashboard(db, eventId)`
`src/dashboard/service.ts` exporta
`eventDashboard(db, eventId): Promise<{ confirmed; pending; checkIns; availableSeats; revenueCents; refunded }>`
(todos `number`). Uma única consulta agregada sobre `tickets` (`count(*) FILTER (...)`,
`sum(price_cents) FILTER (...)`), lida a cada chamada: nunca contadores guardados. A consulta
agrega os ingressos, e `availableSeats` vem da função da F02 com o `EventRow` e as ocupadas
(pendentes + confirmados) da mesma consulta, para que as vagas e os números venham do mesmo
instante. Evento inexistente devolve zeros com vagas `0`.

### Seção da página de gestão (R04)
`src/dashboard/routes.ts` registra `app.manageSections.register({ id: 'painel', order: 300 })`
(reservado a esta feature; a F02 não é editada). A página da F02 só renderiza as seções depois
de confirmar a posse do evento: outro organizador e evento inexistente dão 404 antes de qualquer
`render`; visitante vai a `/entrar` e participante recebe 403 (R13). A seção lê o banco a cada
renderização: recarregar a página mostra os números novos.

HTML (confiável, tudo formatado a partir de números; nada de texto de usuário):
```
<h2>Painel</h2>
<dl class="painel">
<div><dt>Confirmados</dt><dd data-metric="confirmed">3</dd></div>
<div><dt>Pendentes</dt><dd data-metric="pending">0</dd></div>
<div><dt>Check-ins</dt><dd data-metric="checkins">0</dd></div>
<div><dt>Vagas disponíveis</dt><dd data-metric="available">0</dd></div>
<div><dt>Receita</dt><dd data-metric="revenue">R$ 350,00</dd></div>
<div><dt>Estornados</dt><dd data-metric="refunded">0</dd></div>
</dl>
```
Os rótulos são exatamente esses seis. Receita usa `formatBRL` (`R$ 1.234,50`). Cada `<div>` fica
numa linha, o que permite conferir os números com `sed` nos contratos.

### Integração coberta
- X-9: compras pela API e pela vitrine entram nos mesmos números.
- X-10: `Entrada liberada` aumenta Check-ins em 1; `Ingresso já utilizado` não aumenta.
- X-11: cancelado: Confirmados, Pendentes, Check-ins, Vagas e Receita em zero; Estornados conta os
  antigos confirmados (inclusive os que tinham entrado).
- X-12: evento cancelado: check-in de código deste evento responde `Evento cancelado`; código de
  outro evento segue `Ingresso inválido para este evento`.
- X-13: evento cancelado sai da listagem da API e a compra responde `404 event_not_available`.

## Fora do escopo
Atualização em tempo real (recarregar basta), gráficos, exportação, painel fora da página de gestão.
