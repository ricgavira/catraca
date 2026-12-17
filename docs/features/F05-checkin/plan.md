# F05: plano

1. Spec, plano e contrato (primeiro commit); PR em rascunho.
2. Testes que falham (`test/checkin/checkin.test.ts`), via HTTP (`inject`) em Postgres real:
   uma mensagem de R10 por teste, na ordem; código de outro evento cancelado é inválido;
   normalização `" ab12cd34 "`; concorrência real (várias requisições do mesmo código, uma só
   `Entrada liberada`); 404 de organizador alheio e de evento inexistente; visitante e
   participante bloqueados; seção registrada na página de gestão; escape de HTML.
3. `src/checkin/service.ts` (`checkIn`): leitura do ingresso, `UPDATE ... RETURNING` atômico.
4. `src/checkin/routes.ts`: seção da página de gestão e `POST /organizador/eventos/:id/checkin`.
5. `views/checkin/resultado.eta`.
6. Verificação: `gates.sh`; pilha própria (`COMPOSE_PROJECT_NAME=catraca-f05 CATRACA_PORT=3105`)
   com compra pelo fluxo web (0001 confirma, 0004 fica pendente, 0002 recusa) e `curl` no
   check-in; `down.sh`.
7. PR pronto para revisão; avaliação por outro agente; sem merge pelo implementador.
