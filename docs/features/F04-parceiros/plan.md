# F04: plano de implementação

TDD: teste que falha, código mínimo, verde, commit. Testes por HTTP (`app.inject`) sobre Postgres
real, com `testPool`/`testApp` e `partnerKey: 'test-key'`.

1. Chave: as três rotas sem chave e com chave errada dão 401 `unauthorized`; corpo não JSON ou
   malformado com chave errada também dá 401 (hook `onRequest`).
2. `GET /events`: só publicados e não cancelados; campos `id, name, startsAt (-03:00),
   priceCents, availableSeats`; esgotado com 0; rascunho e cancelado fora; vagas refletem
   pendentes.
3. `POST .../purchases`, sucesso: 202 `pending`, `buyer_user_id` nulo, vaga ocupada.
4. Erros: 422 (campo faltando, e-mail ruim, cartão de 15 e 17 dígitos, cartão com espaços,
   cartão não string, corpo não JSON, sem content-type, JSON que não é objeto), 404 (inexistente,
   id malformado, rascunho, cancelado), 409 (esgotado); ordem 422 antes de 404 antes de 409.
5. `GET /tickets/:id`: ingresso da API e da vitrine (`buyer_user_id` preenchido), `checkedIn`
   booleano, 404 `ticket_not_found`.
6. Concorrência: 30 POSTs simultâneos em lotação 5 dão 5 x 202 e 25 x 409, em eventos novos
   repetidos, e nunca mais de 5 ingressos.
7. Gates, verificação na pilha real (projeto `catraca-f04`, porta 3104) com os comandos do
   contrato, `down.sh`.

Arquivos: `src/partner/routes.ts` (plugin), `test/partner/*.test.ts`.
