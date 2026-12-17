# F06: contrato de avaliação

## Pré-requisitos de ambiente
- Linux (ou WSL) ou macOS com Docker (Compose v2 com `--wait`), Git, Node LTS e `curl`.
- Porta 3000 livre. Clone limpo do commit avaliado; comandos na raiz. Nenhuma variável de
  ambiente nem chave de pagamento; `GATEWAY_DELAY_SCALE` **não** definido (atrasos reais).
- Banco vazio: `docker compose down -v`, depois `./scripts/up.sh`.
- Os itens rodam na ordem e dividem o estado. `WEB=http://localhost:3000`.
  `PSQL="docker compose exec -T db psql -U catraca -d catraca -Atc"`.
- Entradas (contas da seed): `curl -s -c a.jar -d email=org-a@catraca.test -d password=catraca123 $WEB/entrar`;
  o mesmo com `org-b@catraca.test` e `-c b.jar`; e com `participante@catraca.test` e `-c p.jar`.
- Funções de apoio (as da F03, mais `mkd`, `st` e `cancel`):
  ```
  mkd() { curl -s -i -b a.jar --data-urlencode "name=Show $RANDOM" -d startsAt=2030-01-15T20:00 \
    --data-urlencode 'venue=Bar do Zé' -d capacity=$1 --data-urlencode 'price=100,00' \
    $WEB/organizador/eventos/novo | tr -d '\r' | sed -n 's#^[Ll]ocation: /organizador/eventos/##p'; }
  mk() { id=$(mkd $1); curl -s -o /dev/null -b a.jar -X POST $WEB/organizador/eventos/$id/publicar; echo $id; }
  buy() { curl -s -o /dev/null -w '%{http_code}\n' -b p.jar -d card=$2 $WEB/eventos/$1/comprar; }
  last() { $PSQL "select id from tickets where event_id='$1' order by created_at desc limit 1"; }
  st() { $PSQL "select status from tickets where id='$1'"; }
  cancel() { curl -s -o /dev/null -w '%{http_code}\n' -b ${2:-a.jar} -d confirm=sim $WEB/organizador/eventos/$1/cancelar; }
  ```
  `mk N` cria e publica um evento de lotação N e imprime o id; `mkd N` só cria (rascunho).
- Datas de 2030 estão no futuro; se o relógio passar disso, use outra data futura.

## Itens

1. **Cenário do enunciado (passos 12 a 14; F06-AC2, F06-AC3, X-8).** `ID=$(mk 5)`.
   `buy $ID 4000000000000003` (cartão lento que aprova); `T5=$(last $ID)`.
   `buy $ID 4000000000000001`; `T6=$(last $ID)`; espere 5 s: `st $T6` imprime `confirmed` e
   `st $T5` imprime `pending`. Ainda antes dos 30 s da compra de `T5`, `cancel $ID` imprime `302`.
   Em até 10 s do cancelamento: `st $T6` imprime `refunded` e `st $T5` imprime `cancelled`.
   Aos 45 s da compra de `T5` (o gateway já "respondeu"): `st $T5` continua `cancelled` e
   `st $T6` continua `refunded`; `$PSQL "select status from tickets where event_id='$ID' order by created_at"`
   não contém `confirmed` nem `pending`.
2. **Página de gestão antes e depois (F06-AC1).** Com `ID=$(mk 3)`:
   `curl -s -b a.jar $WEB/organizador/eventos/$ID` contém `data-section="cancelamento"`, o
   botão `Cancelar evento` e um formulário `POST` para `/organizador/eventos/$ID/cancelar`
   com um campo `confirm`; não contém `Evento cancelado`. Após `cancel $ID` (302), a mesma
   página contém `Evento cancelado` e não contém mais o botão `Cancelar evento`.
3. **Só o dono cancela (F06-AC1, R13).** Com `ID=$(mk 3)`: `cancel $ID b.jar` (outro
   organizador) imprime `404` e o corpo não contém o nome do evento; `cancel evt_inexistente`
   imprime `404`; `cancel $ID p.jar` (participante) imprime `403`; visitante
   (`curl -s -o /dev/null -w '%{http_code}' -d confirm=sim $WEB/organizador/eventos/$ID/cancelar`)
   imprime `302` para `/entrar`. `$PSQL "select cancelled_at is null from events where id='$ID'"`
   imprime `t` (nada mudou).
4. **Rascunho não cancela (F06-AC1).** `D=$(mkd 3)`; `cancel $D` imprime `409`, a resposta
   explica que só evento publicado pode ser cancelado e
   `$PSQL "select cancelled_at is null from events where id='$D'"` imprime `t`.
5. **Confirmação obrigatória e repetição (F06-AC1).** Com `ID=$(mk 3)`:
   `curl -s -o /dev/null -w '%{http_code}\n' -b a.jar -X POST $WEB/organizador/eventos/$ID/cancelar`
   (sem `confirm`) imprime `422` e o evento segue ativo. `cancel $ID` imprime `302`;
   `cancel $ID` de novo imprime `409` com a mensagem `Evento já cancelado`, e `cancelled_at`
   não muda entre as duas chamadas.
6. **Efeitos em massa (F06-AC2, X-8).** `ID=$(mk 6)`. Compre `0001` duas vezes, espere 5 s
   (2 `confirmed`), compre `0004` e `0003` (2 `pending`) e `0002` (espere 5 s: `declined`).
   `cancel $ID`. Em até 10 s:
   `$PSQL "select status, count(*) from tickets where event_id='$ID' group by 1 order by 1"`
   imprime `cancelled|2`, `declined|1`, `refunded|2`. Os ingressos de outro evento (item 1)
   não mudaram.
7. **Resposta atrasada não muda status (F06-AC3).** Aos 45 s da compra `0004`/`0003` do
   item 6, repita a consulta do item 6: a mesma saída. `/meus-ingressos` (`p.jar`) mostra
   `estornado` e `cancelado` para esse evento.
8. **Vitrine (F06-AC4, X-7).** `curl -s $WEB/` não contém o evento do item 6; o evento do
   item 3 (ativo) continua listado.
9. **Não edita nem republica (F06-AC4, X-7).** Com o evento cancelado do item 6:
   `curl -s -o /dev/null -w '%{http_code}\n' -b a.jar -d name=X -d startsAt=2030-01-16T20:00 -d venue=Y -d capacity=9 -d price=10,00 $WEB/organizador/eventos/$ID/editar`
   imprime `409`; `curl -s -o /dev/null -w '%{http_code}\n' -b a.jar -X POST $WEB/organizador/eventos/$ID/publicar`
   imprime `409`; `$PSQL "select name, capacity from events where id='$ID'"` não mudou. A página
   de gestão não oferece o formulário de edição nem o botão `Publicar`.
10. **Não vende e tem zero vagas (F06-AC4, R05).** `buy $ID 4000000000000001` imprime `404`
    e `$PSQL "select count(*) from tickets where event_id='$ID'"` não muda. O evento não
    aparece na vitrine (item 8) e a página de gestão mostra o estado `Cancelado`.
11. **Outro evento não é afetado (X-8).** Compre `0001` em um segundo evento ativo
    (`mk 2`) antes de cancelar o do item 6: seus ingressos seguem `confirmed` depois.
12. **Concorrência com o processador (Review Focus 3).** Com `ID=$(mk 40)`, faça 40 compras
    `0004` em laço (recusadas pelo gateway entre 31 e 39 s) e cancele com `cancel $ID` enquanto o
    processador do gateway ainda trabalha (algumas já recusadas, outras ainda pendentes). A
    requisição de cancelamento responde `302` (nenhum erro de cancelamento, nunca `500`) e, 45 s
    depois, só há estados finais:
    `$PSQL "select status, count(*) from tickets where event_id='$ID' group by 1"` não lista
    `pending` nem `confirmed` (só `cancelled` e `declined`; a soma é 40) e
    `select count(*) from tickets where event_id='$ID' and status in ('pending','confirmed')`
    imprime `0`. Se o processador perder um deadlock, ele é registrado no log e repetido no tick
    seguinte (500 ms); isso é aceitável e não é critério, mas o cancelamento nunca falha.
13. **Gates.** `./scripts/gates.sh` termina com código 0 e lista os testes de `test/cancel/`
    (estorno e cancelamento, rascunho, gateway vencido depois, concorrência com `settleDueTickets`,
    efeitos ponta a ponta, rota e seção).
14. **Encerrar.** `./scripts/down.sh`; `docker ps` sem containers do projeto.

## Cobertura dos critérios

| Critério | Itens |
|---|---|
| F06-AC1 (só publicado, só o dono) | 2, 3, 4, 5 |
| F06-AC2 (até 10 s: confirmados estornados, pendentes cancelados) | 1, 6 |
| F06-AC3 (resposta atrasada do gateway não muda status) | 1, 7, 12 |
| F06-AC4 (sai da vitrine, não vende, não edita, não republica, zero vagas) | 8, 9, 10 |
| X-7 (F02→F06: sai da vitrine e bloqueia edição) | 2, 8, 9 |
| X-8 (F03→F06: ingressos mudam de status e o gateway não os reverte) | 1, 6, 7, 11, 12 |
