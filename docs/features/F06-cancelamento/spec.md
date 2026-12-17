# F06: cancelamento de evento (spec)

## Escopo
O organizador cancela, na página de gestão do evento, um evento publicado. O cancelamento é
definitivo e imediato. Regras: R11 (principal), R02 e R05 (efeitos na vitrine e nas vagas) e R13
(posse). Critérios: F06-AC1 a AC4 e cruzados X-7 (F02→F06) e X-8 (F03→F06) do `docs/PRD.md`.

## Decisões

### Serviço `cancelEvent(pool, organizerId, eventId, now)`
Devolve `'ok' | 'not_found' | 'not_published' | 'already_cancelled'`.
- `not_found`: evento inexistente **ou** de outro organizador (indistinguíveis, R13).
- `not_published`: rascunho. `already_cancelled`: `cancelled_at` já preenchido (sem efeito colateral).
- Em `ok`, **uma transação**: `lockEvent` (`FOR UPDATE`), `cancelled_at = now`, ingressos
  `confirmed` viram `refunded` e `pending` viram `cancelled`. Check-in já feito (`checked_in_at`)
  não impede o estorno e o carimbo é preservado (histórico).
- O efeito é imediato (o enunciado admite até 10 s): vale já na resposta do POST.

### Resposta tardia do gateway (R11, F06-AC3)
`settleDueTickets` (F03) só altera `pending`. Como o cancelamento tira o ingresso de `pending`,
uma resposta que vence depois não muda nada. Não há código novo para isso; a F06 prova com teste.

### Concorrência com o processador do gateway
`settleDueTickets` atualiza muitas linhas em uma instrução, e o cancelamento atualiza as do
evento: ordens de travamento diferentes podem causar `40P01` (deadlock) ou `40001`. Defesa:
1. antes de atualizar, o cancelamento trava as linhas dos ingressos do evento em ordem
   determinística (`SELECT id ... WHERE event_id = $1 AND status IN ('pending','confirmed')
   ORDER BY id FOR UPDATE`) e atualiza por esses ids;
2. a transação inteira é repetida até 3 vezes se o erro for `40P01` ou `40001`.
Um ingresso que o gateway resolveu antes da trava é tratado com o status novo (confirmado vira
estornado; recusado fica recusado). Resultado: nenhum ingresso do evento termina `confirmed` nem
`pending` (Review Focus 3 do plano).

### Rota e seção de gestão
- `POST /organizador/eventos/:id/cancelar`: `requireRole('organizer')`; evento alheio ou
  inexistente: 404 sem dados do evento. Rascunho: 409 com a mensagem
  `Só evento publicado pode ser cancelado`. Já cancelado: 409 `Evento já cancelado` (nada muda).
  Sucesso: redireciona (302) para `/organizador/eventos/:id`.
- A seção `cancelamento` (ordem 200, registrada com `app.manageSections.register`) mostra, em
  evento publicado e ativo, um formulário `POST` com a caixa `confirm` ("Confirmo o
  cancelamento, que não pode ser desfeito") e o botão `Cancelar evento`; o servidor exige
  `confirm=sim` (sem ele: 422 e nada muda). Cancelado: o texto `Evento cancelado` e a data.
  Rascunho: texto explicando que só publicado pode ser cancelado, sem botão. Tudo escapado.

### Efeitos nas demais features (nenhuma edição fora de `src/cancel/`)
`updateEvent` e `publishEvent` (F02) já recusam evento cancelado com 409; `listOnSale` o exclui e
`availableSeats` devolve 0; `purchase` (F03) responde `event_not_available` (HTTP 404). A F06
verifica isso ponta a ponta.

## Fora de escopo
Check-in (F05), números do painel (F07) e a API (F04), que apenas leem `cancelled_at` e os status.
