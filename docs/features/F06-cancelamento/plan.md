# F06: plano de implementação

TDD: cada passo começa por um teste que falha, depois o mínimo de código, depois verde e commit.

1. `src/cancel/service.ts`: `cancelEvent`. Testes (Postgres real): confirmados viram `refunded`
   e pendentes `cancelled`, recusados ficam; ingressos de outro evento intocados; rascunho
   `not_published`; segunda chamada `already_cancelled`; evento alheio ou inexistente
   `not_found` sem alterar nada.
2. Gateway vencido depois: ingresso pendente com cartão lento (0003) é cancelado, o horário
   vence, `settleDueTickets` roda e o status segue `cancelled` (idem 0001: `refunded`).
3. Concorrência: `settleDueTickets` em laço contra `cancelEvent`, centenas de pendentes vencidos,
   várias rodadas; sem erro e nenhum `confirmed`/`pending` no evento cancelado. Depois adiciona a
   trava ordenada por id e o retry de 3 tentativas em `40P01`/`40001` (teste do retry com
   erro injetado).
4. `src/cancel/routes.ts`: seção `cancelamento` (ordem 200) e `POST /organizador/eventos/:id/cancelar`.
   Testes via HTTP: visitante 302, participante 403, evento alheio/inexistente 404 sem dados,
   rascunho 409, sem `confirm` 422, sucesso 302, repetido 409; página mostra o controle e depois
   `Evento cancelado`; nome do evento escapado na seção.
5. Ponta a ponta: após cancelar, a vitrine não lista o evento, editar e publicar dão 409,
   comprar dá 404 e `availableSeats` é 0.
6. Gates, verificação na pilha real (`COMPOSE_PROJECT_NAME=catraca-f06 CATRACA_PORT=3106`) com
   atrasos reais, relatório.
