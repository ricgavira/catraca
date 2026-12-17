# F04: contrato de avaliação

## Pré-requisitos de ambiente
- Linux (ou WSL) ou macOS com Docker (Compose v2 com `--wait`), Git, Node LTS, `curl`, `xargs`
  e `grep`. Clone limpo do commit avaliado; comandos na raiz do clone.
- Porta 3000 livre; sem variáveis de ambiente; `GATEWAY_DELAY_SCALE` **não** definido
  (atrasos reais). Banco vazio: `docker compose down -v`, depois `./scripts/up.sh`.
- Os itens rodam na ordem e dividem estado.
  `WEB=http://localhost:3000; API=http://localhost:3000; KEY=catraca-partner-dev-key`.
  `PSQL="docker compose exec -T db psql -U catraca -d catraca -Atc"`.
- Entrada do organizador: `curl -s -c a.jar -d email=org-a@catraca.test -d password=catraca123 $WEB/entrar`;
  do participante, o mesmo com `participante@catraca.test` e `-c p.jar`.
- Funções de apoio:
  ```
  newev() { curl -s -i -b a.jar --data-urlencode "name=Show $RANDOM" -d startsAt=2030-01-15T20:00 \
    --data-urlencode 'venue=Bar do Zé' -d capacity=$1 --data-urlencode 'price=100,00' \
    $WEB/organizador/eventos/novo | tr -d '\r' | sed -n 's#^[Ll]ocation: /organizador/eventos/##p'; }
  mk() { id=$(newev $1); curl -s -o /dev/null -b a.jar -X POST $WEB/organizador/eventos/$id/publicar; echo $id; }
  one() { curl -s -H "X-Api-Key: $KEY" $API/api/partner/events | grep -o "{[^{}]*$1[^{}]*}"; }
  api() { curl -s -w ' %{http_code}\n' -H "X-Api-Key: $KEY" "$@"; }
  post() { curl -s -w ' %{http_code}\n' -X POST "$API/api/partner/events/$1/purchases" \
    -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d "$2"; }
  buy() { post $1 "{\"buyerEmail\":\"api@example.com\",\"cardNumber\":\"$2\"}"; }
  ```
  `mk N` cria e publica um evento de lotação N (R$ 100,00) e imprime o id; `newev N` só cria
  (rascunho). Datas de 2030 estão no futuro; se o relógio passar disso, use outra data futura.

## Itens

1. **Sem chave ou chave errada: 401 nas três rotas (F04-AC2).** Para cada uma de
   `GET $API/api/partner/events`, `POST $API/api/partner/events/x/purchases` e
   `GET $API/api/partner/tickets/x`, `curl -s -w ' %{http_code}\n'` sem cabeçalho e com
   `-H "X-Api-Key: errada"` imprime `{"error":"unauthorized"} 401` (6 execuções).
2. **401 vence corpo inválido (F04-AC2).**
   `curl -s -w ' %{http_code}\n' -X POST $API/api/partner/events/x/purchases -H 'Content-Type: application/json' -d '{nao e json'`
   imprime `{"error":"unauthorized"} 401`; o mesmo com `-H 'Content-Type: text/plain' -d lixo`
   e com chave errada. Com a chave certa, a mesma requisição vira `422` (item 7).
3. **Listagem só com publicados (F04-AC1, F04-AC4, X-3).** `DR=$(newev 2)` (rascunho):
   `one $DR` não imprime nada. `E=$(mk 2)`: `one $E` imprime um objeto com exatamente as
   chaves `id,name,startsAt,priceCents,availableSeats`, `priceCents` 10000, `availableSeats` 2 e
   `startsAt` `2030-01-15T20:00:00-03:00`; `api $API/api/partner/events` termina em ` 200`. Nome,
   data e preço batem com o que `curl -s $WEB/` mostra para o evento (`15/01/2030 20:00`,
   `R$ 100,00`, 2 vagas), conferindo X-3.
4. **Compra válida (F04-AC1, X-4).** `buy $E 4000000000000004` imprime
   `{"ticketId":"tkt_...","code":"XXXXXXXX","status":"pending"} 202`, com `code` de 8
   caracteres A-Z0-9. Guarde `T` com o `ticketId` (sem `jq`: `T=<ticketId impresso>`).
   `$PSQL "select status, buyer_user_id is null, price_cents, gateway_outcome from tickets where id='$T'"`
   imprime `pending|t|10000|declined`. A listagem mostra `availableSeats` 1 para `$E` (a compra
   ocupa vaga): `one $E` mostra `"availableSeats":1`.
5. **Consulta e gateway (F04-AC1, X-4).** `api $API/api/partner/tickets/$T` imprime
   `{"ticketId":"$T","code":"...","eventId":"$E","status":"pending","checkedIn":false} 200`, com
   exatamente essas 5 chaves. Aos 45 s da compra do item 4 a mesma consulta mostra
   `"status":"declined"` e `one $E` volta a `"availableSeats":2` (a recusa libera a vaga).
   Uma compra com `4000000000000001` confirma em até 5 s: a consulta mostra `"confirmed"`.
6. **Consulta de ingresso da vitrine (X-4).** Com `E6=$(mk 2)`,
   `curl -s -b p.jar -d card=4000000000000001 $WEB/eventos/$E6/comprar` e
   `VT=$($PSQL "select id from tickets where event_id='$E6' and buyer_user_id is not null limit 1")`,
   `api $API/api/partner/tickets/$VT` responde `200` com `eventId` igual a `$E6` e o `code` que
   `/meus-ingressos` mostra. `checkedIn` é `false`; depois de
   `$PSQL "update tickets set checked_in_at=now() where id='$VT'"` passa a `true`.
7. **Corpo inválido: 422 (F04-AC3).** Com `E2=$(mk 5)`, cada requisição abaixo (chave certa)
   imprime `{"error":"invalid_request"} 422` e
   `$PSQL "select count(*) from tickets where event_id='$E2'"` continua `0`:
   `buy $E2 123`; `buy $E2 400000000000000` (15 dígitos); `buy $E2 40000000000000011` (17);
   `buy $E2 "4000 0000 0000 0001"` (espaços); `buy $E2 abcdabcdabcdabcd`;
   `post $E2 '{"cardNumber":"4000000000000001"}'` (sem e-mail);
   `post $E2 '{"buyerEmail":"ana@example.com"}'` (sem cartão);
   `post $E2 '{"buyerEmail":"semarroba","cardNumber":"4000000000000001"}'`;
   `post $E2 '{"buyerEmail":"a@b.com","cardNumber":4000000000000001}'` (cartão número);
   `post $E2 '{nao e json'`; `post $E2 '[]'`; `post $E2 ''` (corpo vazio); e um POST com a chave
   e sem `Content-Type`.
8. **Evento indisponível: 404 (F04-AC3).** `buy $DR 4000000000000001`,
   `buy evt_inexistente 4000000000000001` e `buy "a%20b%27;--" 4000000000000001` imprimem
   `{"error":"event_not_available"} 404`; nenhum 500. Cancelado: com `C=$(mk 3)` e
   `curl -s -o /dev/null -b a.jar -X POST $WEB/organizador/eventos/$C/cancelar`, `buy $C ...`
   imprime `404` e `$C` não aparece na listagem (F04-AC4). (Este passo exige a F06 integrada;
   sem ela, cancele com `$PSQL "update events set cancelled_at=now() where id='$C'"`.)
9. **Ordem dos erros (F04-AC3).** `buy evt_inexistente 123` (cartão inválido, evento
   inexistente) imprime `422`, não `404`. Cartão inválido em evento esgotado também é `422`.
   Evento inexistente com corpo válido é `404`.
10. **Sem vaga: 409 (F04-AC3, X-3).** `S=$(mk 1)`; `buy $S 4000000000000001` imprime `202`;
    de novo imprime `{"error":"sold_out"} 409`. A listagem mostra `$S` com `availableSeats` 0
    (esgotado continua listado) e a vitrine mostra `Ingressos esgotados`.
11. **Rajada de 30 compras, evento 1 (F04-AC5, R07).**
    ```
    E4=$(mk 5)
    seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" \
      -X POST "$API/api/partner/events/$E4/purchases" \
      -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
      -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c
    ```
    imprime exatamente `5 202` e `25 409`.
    `$PSQL "select count(*) from tickets where event_id='$E4'"` imprime `5`; em até 10 s o painel
    de `$E4` (se a F07 estiver integrada) mostra Confirmados 5 e Vagas disponíveis 0, e
    `$PSQL "select count(*) from tickets where event_id='$E4' and status='confirmed'"` imprime `5`.
12. **Rajada, eventos seguintes (F04-AC5).** Repita o bloco do item 11 com um evento novo
    (`E5=$(mk 5)`): `5 202` e `25 409`, 5 ingressos no banco. Repita mais 3 vezes: todas as
    rodadas dão `5 202` e `25 409`, e nunca há mais de 5 ingressos por evento.
13. **Rajada mista vitrine e API (X-4, R07).** Com `M=$(mk 5)`, dispare em paralelo 10 compras
    da vitrine (`-b p.jar -d card=4000000000000001 $WEB/eventos/$M/comprar`) e 30 da API:
    exatamente 5 respostas de sucesso no total (302 na vitrine, 202 na API) e
    `$PSQL "select count(*) from tickets where event_id='$M'"` imprime `5`.
14. **Consulta inexistente: 404 (F04-AC1).** `api $API/api/partner/tickets/tkt_inexistente`
    imprime `{"error":"ticket_not_found"} 404`; o mesmo com o id `a%20b%27`.
15. **Gates.** `./scripts/gates.sh` termina com código 0 e lista, entre os testes, os de
    `test/partner/` (401, 422, 404, 409, ordem, listagem, consulta, rajada de 30).
16. **Encerrar.** `./scripts/down.sh`; `docker ps` sem containers do projeto.

## Cobertura dos critérios

| Critério | Itens |
|---|---|
| F04-AC1 (três rotas no contrato fixo: campos, status, códigos) | 3, 4, 5, 14 |
| F04-AC2 (401 sem chave ou chave errada, mesmo com corpo inválido) | 1, 2 |
| F04-AC3 (ordem 422, 404, 409) | 7, 8, 9, 10 |
| F04-AC4 (listagem só publicados e não cancelados, `availableSeats` de R05) | 3, 8, 10 |
| F04-AC5 (rajada de 30: 5 x 202 e 25 x 409, em 2 ou mais eventos) | 11, 12, 15 |
| X-3 (F02→F04: evento publicado aparece com mesmo nome, data, preço e vagas) | 3, 10 |
| X-4 (F03→F04: compra pela API ocupa vaga, passa pelo gateway, é consultável; a da vitrine também) | 4, 5, 6, 13 |
