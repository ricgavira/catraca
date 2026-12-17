# F03: contrato de avaliação

## Pré-requisitos de ambiente
- Linux (ou WSL) ou macOS com Docker (Compose v2 com `--wait`), Git, Node LTS, `curl` e `xargs`.
- Porta 3000 livre. Clone limpo do commit avaliado; comandos na raiz do clone. Nenhuma
  variável de ambiente nem chave de pagamento; `GATEWAY_DELAY_SCALE` **não** definido (atrasos reais).
- Banco vazio: `docker compose down -v`, depois `./scripts/up.sh`.
- Os itens rodam na ordem e dividem o estado. `WEB=http://localhost:3000`.
  `PSQL="docker compose exec -T db psql -U catraca -d catraca -Atc"`.
- Entradas: `curl -s -c a.jar -d email=org-a@catraca.test -d password=catraca123 $WEB/entrar` e
  o mesmo com `participante@catraca.test` e `-c p.jar`.
- Funções de apoio:
  ```
  mk() { id=$(curl -s -i -b a.jar --data-urlencode "name=Show $RANDOM" -d startsAt=2030-01-15T20:00 \
    --data-urlencode 'venue=Bar do Zé' -d capacity=$1 --data-urlencode 'price=100,00' \
    $WEB/organizador/eventos/novo | tr -d '\r' | sed -n 's#^[Ll]ocation: /organizador/eventos/##p');
    curl -s -o /dev/null -b a.jar -X POST $WEB/organizador/eventos/$id/publicar; echo $id; }
  buy() { curl -s -o /dev/null -w '%{http_code}\n' -b p.jar -d card=$2 $WEB/eventos/$1/comprar; }
  last() { $PSQL "select id from tickets where event_id='$1' order by created_at desc limit 1"; }
  ```
  `mk N` cria e publica um evento de lotação N (preço 100,00) e imprime o id; `buy ID CARTAO`
  imprime o status HTTP.
- Datas de 2030 estão no futuro; se o relógio passar disso, use outra data futura.

## Itens

1. **Acesso (F03-AC5).** `curl -s -i $WEB/meus-ingressos` (visitante) responde `302` com
   `Location: /entrar`. Com `a.jar` (organizador) responde `403`. Com `p.jar` responde `200`
   e contém `Meus ingressos`.
2. **Compra exige participante.** Com `ID=$(mk 5)`:
   `curl -s -i -d card=4000000000000001 $WEB/eventos/$ID/comprar` (visitante) responde `302`
   para `/entrar`; o mesmo com `-b a.jar` responde `403`;
   `$PSQL "select count(*) from tickets"` imprime `0`.
3. **Compra responde sem esperar o gateway (F03-AC1, X-2).** Com cartão 0004 (lento):
   `time curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -b p.jar -d card=4000000000000004 $WEB/eventos/$ID/comprar`
   imprime `302 http://localhost:3000/meus-ingressos` em menos de 1 s. Guarde `T4=$(last $ID)`.
   `$PSQL "select status, price_cents, length(code), buyer_email, buyer_user_id is not null, gateway_outcome from tickets where id='$T4'"`
   imprime `pending|10000|8|participante@catraca.test|t|declined`. A vaga está ocupada:
   `curl -s $WEB/` mostra `4 vagas disponíveis` para o evento.
4. **Meus ingressos (F03-AC5).** `curl -s -b p.jar $WEB/meus-ingressos` contém o nome do evento,
   `pendente` e o código lido por `$PSQL "select code from tickets where id='$T4'"`. O mesmo GET
   com outra conta participante (criada em `/cadastro`) não contém esse código.
5. **Cartão 0001 confirma em até 5 s (F03-AC4).** `buy $ID 4000000000000001` imprime `302`;
   `T1=$(last $ID)`. `$PSQL "select status from tickets where id='$T1'"` imprime `pending`
   logo após a compra e, em até 5 s dela, `confirmed`. `/meus-ingressos` passa a conter
   `confirmado`.
6. **Atraso lento (F03-AC4).** `$PSQL "select extract(epoch from gateway_due_at - created_at) between 31 and 39 from tickets where id='$T4'"`
   imprime `t`. Aos 29 s da compra do item 3 o `T4` continua `pending` (com `T1` do item 5,
   a vitrine mostra `3 vagas disponíveis`); aos 45 s é `declined` e a vitrine passa a mostrar
   `4 vagas disponíveis` (a recusa liberou a vaga; só `T1` ocupa).
7. **Recusa rápida libera a vaga (F03-AC4, R08).** `buy $ID 4000000000000002`; `T2=$(last $ID)`;
   em até 5 s `$PSQL "select status from tickets where id='$T2'"` imprime `declined` e
   `$PSQL "select count(*) from tickets where event_id='$ID' and status in ('pending','confirmed')"`
   não o inclui (imprime `1`: só `T1`).
8. **Atrasos e resultados por final (F03-AC4).** Com `ID=$(mk 20)`, compre em sequência com
   `0001`, `0002`, `0003`, `0004` e `1234` (um por vez). Então
   `$PSQL "select gateway_outcome, round(extract(epoch from gateway_due_at - created_at)) from tickets where event_id='$ID' order by created_at"`
   imprime cinco linhas: `approved|2..4`, `declined|2..4`, `approved|31..39`, `declined|31..39`,
   `declined|2..4`. Aos 45 s da primeira compra o status, na mesma ordem, é
   `confirmed, declined, confirmed, declined, declined`.
9. **Cartão inválido não cria ingresso (F03-AC6).** Para cada `card` em `400000000000000`
   (15 dígitos), `40000000000000011` (17), `abcdabcdabcdabcd`, vazio e `4000000000000001x`:
   `buy $ID $card` imprime `422`, a página mostra uma mensagem sobre o cartão e
   `$PSQL "select count(*) from tickets"` não muda.
10. **Sem vaga, "Ingressos esgotados" (F03-AC2, X-2).** Com `ID=$(mk 1)`: `buy $ID 4000000000000001`
    imprime `302`. `curl -s $WEB/` mostra `Ingressos esgotados` para esse evento e **não**
    contém `action="/eventos/$ID/comprar"`. Nova tentativa:
    `curl -s -i -b p.jar -d card=4000000000000001 $WEB/eventos/$ID/comprar` responde `409` e o
    corpo contém `Ingressos esgotados`; `select count(*) from tickets where event_id='$ID'`
    continua `1`.
11. **Rascunho não é comprável (X-2).** Crie um evento sem publicar (só o primeiro `curl` de
    `mk`, guardando o id em `DRAFT`): `buy $DRAFT 4000000000000001` imprime `404`, nenhum ingresso
    é criado; o mesmo para `buy evt_inexistente 4000000000000001`. Evento publicado com vaga é
    comprável (itens 3 e 5).
12. **Concorrência (F03-AC3, R07).** Rajada de 30 compras simultâneas para lotação 5:
    ```
    ID=$(mk 5)
    seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w '%{http_code}\n' -b p.jar \
      -d card=4000000000000001 $WEB/eventos/$ID/comprar | sort | uniq -c
    ```
    imprime exatamente `5 302` e `25 409`. `select count(*) from tickets where event_id='$ID'`
    imprime `5`. Repita o bloco **10 vezes**, cada uma com um evento novo (`ID=$(mk 5)`): todas
    as 10 rodadas dão `5 302` e `25 409`, e nunca mais de 5 ingressos por evento.
13. **Recusa libera a vaga sob venda (R05).** Com `ID=$(mk 5)`, 5 compras com `0002`; em até 5 s
    todas `declined`; 5 novas compras com `0001` são aceitas (`302`) e uma sexta, enquanto as
    anteriores estão pendentes ou confirmadas, responde `409`.
14. **Preço pago congelado (F03-AC7, R03).** No evento do item 3, edite o preço para `150,00`
    (POST `/organizador/eventos/$ID/editar` com `a.jar`, `name`, `startsAt`, `venue`, `capacity`
    e `price`). Os ingressos antigos seguem com `price_cents=10000`; uma compra nova grava `15000`.
15. **Reinício do servidor (R06, R08).** Compre com `0004`, rode `docker compose restart app`
    antes do vencimento e espere o servidor responder: o ingresso, ainda `pending`, termina
    `declined` entre 31 e 39 s da compra (o horário está no banco).
16. **Gates.** `./scripts/gates.sh` termina com código 0 e lista, entre os testes, os de
    `test/tickets/` (gateway por final, 15 dígitos, 30 compras simultâneas em 10 eventos, esgotado
    na vitrine, preço congelado, settle não altera ingresso não pendente).
17. **Encerrar.** `./scripts/down.sh`; `docker ps` sem containers do projeto.

## Cobertura dos critérios

| Critério | Itens |
|---|---|
| F03-AC1 (compra sem esperar o gateway, pendente, ocupa vaga) | 3, 12 |
| F03-AC2 (`Ingressos esgotados`) | 10 |
| F03-AC3 (30 simultâneas, lotação 5, 10 eventos) | 12, 16 |
| F03-AC4 (0001 confirma em 5 s; recusa libera; 0003 e 0004 entre 30 e 40 s) | 5, 6, 7, 8, 13, 15 |
| F03-AC5 (Meus ingressos: evento, status, código) | 1, 4 |
| F03-AC6 (cartão sem 16 dígitos) | 9 |
| F03-AC7 (preço da compra) | 14 |
| X-2 (publicado comprável; rascunho não; última vaga esgotada) | 3, 10, 11 |
