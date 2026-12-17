# F03: plano de implementação

TDD: cada passo começa por um teste que falha, depois o mínimo de código, depois verde e commit.

1. `src/tickets/status.ts`: `STATUS_LABEL`. Teste: rótulos pendente, confirmado, recusado,
   cancelado, estornado.
2. `src/tickets/gateway.ts`: `simulateGateway(card, random)`. Teste: cada final dá resultado e
   faixa de atraso (com `random` injetado em 0 e perto de 1).
3. `src/tickets/purchase.ts`: `purchase`. Testes: cartão de 15 dígitos e e-mail inválido não
   criam ingresso; compra nasce `pending`, ocupa vaga, guarda preço e código de 8 caracteres;
   rascunho, cancelado e inexistente dão `event_not_available`; sem vaga `sold_out`; atraso
   multiplicado por `delayScale`; preço pago não muda quando o evento muda.
4. `settleDueTickets` (em `gateway.ts`): testes de aprovado, recusado (libera a vaga), ainda
   não vencido, não pendente intocado, e sobrevivência a reinício (novo pool).
5. Concorrência: 30 `purchase` simultâneos com lotação 5 em 10 eventos novos seguidos: 5 `ok`,
   25 `sold_out`, 5 ingressos no banco. Repetido pela rota HTTP.
6. `src/tickets/routes.ts` + `views/ingressos/*` + gancho na vitrine: testes de rota (visitante
   redireciona, organizador 403, participante compra, esgotado, cartão inválido, Meus ingressos
   só mostra os próprios).
7. `src/tickets/tick.ts` chama `settleDueTickets`; `server.ts` já agenda a cada 500 ms.
8. Gates, verificação na pilha real com atrasos padrão, relatório.
