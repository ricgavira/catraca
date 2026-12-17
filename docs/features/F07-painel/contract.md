# F07: contrato de avaliação

Última feature: o contrato roda o Fluxo do avaliador do enunciado (passos 2 a 16) numa pilha
limpa, com atrasos reais do gateway, pela interface e pela API de parceiros, e cobre os critérios
F07-AC1 a AC3 e os cruzados X-9 a X-13.

## Pré-requisitos de ambiente
- Linux (ou WSL) ou macOS com Docker (Compose v2 com `--wait`), Git, Node LTS, `curl`, `xargs`,
  `sed`, `grep` e `paste`. Clone limpo do commit avaliado; comandos na raiz do clone.
- Porta 3000 livre; sem variáveis de ambiente; `GATEWAY_DELAY_SCALE` **não** definido (atrasos
  reais). Banco vazio: `docker compose down -v`, depois `./scripts/up.sh`.
- Os itens rodam na ordem e dividem estado (E1 a E5 vêm dos itens anteriores). As esperas de 5 s,
  30 s, 45 s e 10 s são as do enunciado. O contrato inteiro leva cerca de 3 minutos.
- ```
  WEB=http://localhost:3000; API=http://localhost:3000; KEY=catraca-partner-dev-key
  PSQL="docker compose exec -T db psql -U catraca -d catraca -Atc"
  curl -s -c a.jar -d email=org-a@catraca.test -d password=catraca123 $WEB/entrar
  curl -s -c b.jar -d email=org-b@catraca.test -d password=catraca123 $WEB/entrar
  curl -s -c p.jar -d email=participante@catraca.test -d password=catraca123 $WEB/entrar
  ```
- Funções de apoio:
  ```
  newev() { curl -s -i -b ${3:-a.jar} --data-urlencode "name=Show $RANDOM" -d startsAt=$(date -d '+35 days' +%Y-%m-%dT20:00) \
    --data-urlencode 'venue=Bar do Zé' -d capacity=$1 --data-urlencode "price=${2:-100,00}" \
    $WEB/organizador/eventos/novo | tr -d '\r' | sed -n 's#^[Ll]ocation: /organizador/eventos/##p'; }
  pub() { curl -s -o /dev/null -w '%{http_code}\n' -b ${2:-a.jar} -X POST $WEB/organizador/eventos/$1/publicar; }
  mk() { id=$(newev "$@"); pub $id ${3:-a.jar} >/dev/null; echo $id; }
  apibuy() { curl -s -w ' %{http_code}\n' -X POST "$API/api/partner/events/$1/purchases" \
    -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
    -d "{\"buyerEmail\":\"${3:-api@example.com}\",\"cardNumber\":\"$2\"}"; }
  tk() { curl -s -H "X-Api-Key: $KEY" "$API/api/partner/tickets/$1"; }
  seats() { curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events" | grep -o "{[^{}]*\"id\":\"$1\"[^{}]*}"; }
  dash() { curl -s -b ${2:-a.jar} $WEB/organizador/eventos/$1 \
    | sed -n 's#.*<dt>\([^<]*\)</dt><dd data-metric="[a-z]*">\([^<]*\)</dd>.*#\1=\2#p' | paste -sd'|'; }
  ci() { curl -s -b ${3:-a.jar} --data-urlencode "code=$2" $WEB/organizador/eventos/$1/checkin \
    | sed -n 's#.*data-checkin-status="[a-z]*"><strong>\([^<]*\)</strong>.*#\1#p'; }
  cancel() { curl -s -o /dev/null -w '%{http_code}\n' -b ${2:-a.jar} -d confirm=sim $WEB/organizador/eventos/$1/cancelar; }
  ```
  `mk N [preço] [jar]` cria e publica um evento (data daqui a 35 dias, R$ 100,00 por padrão) e
  imprime o id; `dash ID [jar]` imprime os seis números em uma linha, por exemplo
  `Confirmados=3|Pendentes=0|Check-ins=0|Vagas disponíveis=0|Receita=R$ 350,00|Estornados=0`
  (vazio se a página não mostra o painel); `ci ID CÓDIGO [jar]` imprime a mensagem do check-in.

## Itens

1. **Subida limpa e painel de evento novo (enunciado passo 1; F07-AC3).** `./scripts/up.sh`
   termina com código 0; `curl -s -o /dev/null -w '%{http_code}\n' $WEB/health` imprime `200`.
   Com `Z=$(mk 4)`: `dash $Z` imprime exatamente
   `Confirmados=0|Pendentes=0|Check-ins=0|Vagas disponíveis=4|Receita=R$ 0,00|Estornados=0`. A
   página `curl -s -b a.jar $WEB/organizador/eventos/$Z` contém `data-section="painel"`, vem
   depois de `data-section="checkin"` e `data-section="cancelamento"` e traz os seis rótulos
   `Confirmados`, `Pendentes`, `Check-ins`, `Vagas disponíveis`, `Receita`, `Estornados`.
2. **Rascunho, data passada, publicação (passos 2 a 4).** `E1=$(newev 2)` imprime um id;
   `curl -s $WEB/` e `curl -s -H "X-Api-Key: $KEY" $API/api/partner/events` não contêm `$E1`.
   Criar com a data de ontem
   (`curl -s -o /dev/null -w '%{http_code}\n' -b a.jar --data-urlencode 'name=Passado' -d startsAt=$(date -d yesterday +%Y-%m-%dT20:00) --data-urlencode 'venue=Bar' -d capacity=2 --data-urlencode 'price=100,00' $WEB/organizador/eventos/novo`)
   imprime `422` e nenhum evento novo aparece na lista do organizador. `pub $E1` imprime `302`;
   `seats $E1` contém `"availableSeats":2` e `"priceCents":10000`; `curl -s $WEB/` contém o evento.
   `dash $E1` imprime `Confirmados=0|Pendentes=0|Check-ins=0|Vagas disponíveis=2|Receita=R$ 0,00|Estornados=0`.
3. **Compra pela vitrine, conta de participante nova (passo 5; X-9).** Crie a conta pela interface:
   `curl -s -c n.jar -d name=Novo -d email=novo$RANDOM@example.com -d password=senha12345 $WEB/cadastro`
   (302). `curl -s -o /dev/null -w '%{http_code}\n' -b n.jar -d card=4000000000000001 $WEB/eventos/$E1/comprar`
   imprime `302`. Logo em seguida `curl -s -b n.jar $WEB/meus-ingressos` mostra o evento, `pendente`
   e um código; `dash $E1` mostra `Pendentes=1` e `Vagas disponíveis=1`. Recarregando a página
   por até 5 s o ingresso vira `confirmado`. `C1=$($PSQL "select code from tickets where event_id='$E1' and buyer_email like 'novo%'")`.
   `dash $E1` mostra `Confirmados=1|Pendentes=0`, `Receita=R$ 100,00`.
4. **Compra lenta pela API e esgotado (passos 6 e 7; X-9).** `apibuy $E1 4000000000000004 t2@example.com`
   imprime `{"ticketId":"tkt_...","code":"XXXXXXXX","status":"pending"} 202`; guarde `T2` e `C2`.
   `seats $E1` contém `"availableSeats":0`. Antes de 30 s: `apibuy $E1 4000000000000001` imprime
   `{"error":"sold_out"} 409`; `curl -s -b n.jar $WEB/` contém `Ingressos esgotados`; `dash $E1`
   mostra `Confirmados=1|Pendentes=1|...|Vagas disponíveis=0|Receita=R$ 100,00`.
5. **Recusa libera a vaga (passo 8).** Aos 45 s da compra do item 4: `tk $T2` contém
   `"status":"declined"`; `seats $E1` contém `"availableSeats":1`; `dash $E1` mostra
   `Pendentes=0` e `Vagas disponíveis=1`, `Receita=R$ 100,00` (recusado não soma). `apibuy $E1 4000000000000001 t3@example.com`
   imprime `202`; guarde `T3`; em até 5 s `tk $T3` contém `"status":"confirmed"`.
6. **Preço novo, lotação e painel (passo 9; F07-AC1, F07-AC2, X-9).** Reduzir a lotação de E1 para 1 é
   rejeitado:
   `curl -s -o /dev/null -w '%{http_code}\n' -b a.jar --data-urlencode "name=Show E1" -d startsAt=$(date -d '+35 days' +%Y-%m-%dT20:00) --data-urlencode 'venue=Bar' -d capacity=1 --data-urlencode 'price=100,00' $WEB/organizador/eventos/$E1/editar`
   imprime `422` (e `select capacity from events where id='$E1'` continua `2`). Com `capacity=3` e
   `price=150,00` imprime `302`. `apibuy $E1 4000000000000001 t4@example.com` (`T4`) e, em até 5 s,
   `tk $T4` contém `confirmed`. `dash $E1` imprime exatamente
   `Confirmados=3|Pendentes=0|Check-ins=0|Vagas disponíveis=0|Receita=R$ 350,00|Estornados=0`
   (10000 + 10000 + 15000: cada compra com o preço da época). Confira contra o banco:
   `$PSQL "select count(*) filter (where status='confirmed'), count(*) filter (where status='pending'), coalesce(sum(price_cents) filter (where status='confirmed'),0), count(*) filter (where status='refunded') from tickets where event_id='$E1'"`
   imprime `3|0|35000|0`.
7. **Check-in e Check-ins (passo 10; X-10).** `ci $E1 $C1` imprime `Entrada liberada`; `ci $E1 $C1`
   imprime `Ingresso já utilizado`; `ci $E1 $C2` imprime `Ingresso não confirmado`; `ci $E1 ZZZZZZZZ`
   imprime `Ingresso inválido para este evento`. `dash $E1` mostra `Confirmados=3` e `Check-ins=1`
   (o segundo uso e as recusas não somam); `$PSQL "select count(*) from tickets where event_id='$E1' and status='confirmed' and checked_in_at is not null"` imprime `1`.
   Guarde `URL=$WEB/organizador/eventos/$E1`.
8. **Só o dono vê o painel (passo 11; F07-AC3, R13).** `curl -s -b b.jar $WEB/organizador` não
   contém o nome de E1; `curl -s -o /dev/null -w '%{http_code}\n' -b b.jar $URL` imprime `404` e o
   corpo (`curl -s -b b.jar $URL`) não contém `Confirmados`, `Receita`, `data-metric` nem o
   nome do evento; `dash $E1 b.jar` não imprime nada. Como participante (`p.jar`) o mesmo GET
   imprime `403` e sem dados; deslogado imprime `302` com `Location: /entrar`. `E2=$(mk 1 20,00 b.jar)`;
   o id aparece em `curl -s -H "X-Api-Key: $KEY" $API/api/partner/events`; `apibuy $E2 4000000000000001`
   imprime `202`; `C3` = `$PSQL "select code from tickets where event_id='$E2'"`. De volta como A:
   `ci $E1 $C3` imprime `Ingresso inválido para este evento` e `dash $E1` continua com `Check-ins=1`.
   `dash $E2 b.jar` mostra `Pendentes=1|...|Vagas disponíveis=0`; `dash $E2` (como A) não imprime nada.
9. **Cancelamento e painel zerado (passos 12 a 14; F07-AC1, X-11, X-12, X-13).** `E3=$(mk 5 50,00)`.
   Abra a página de gestão (`dash $E3` imprime `Vagas disponíveis=5`). `apibuy $E3 4000000000000003` (`T5`, lento que aprova)
   e logo depois `apibuy $E3 4000000000000001` (`T6`, `C6`=`$PSQL "select code from tickets where id='$T6'"`).
   Espere `tk $T6` ficar `confirmed` (até 5 s); `dash $E3` mostra `Confirmados=1|Pendentes=1|...|Vagas disponíveis=3|Receita=R$ 50,00`.
   Antes de 30 s da compra de `T5`: `cancel $E3` imprime `302`. `curl -s $WEB/` e a listagem da API não
   contêm `$E3`; `apibuy $E3 4000000000000001` imprime `{"error":"event_not_available"} 404`
   (X-13). Em até 10 s: `tk $T6` contém `refunded`, `tk $T5` contém `cancelled`. A página de gestão
   de E3 não tem o formulário de edição (`curl -s -b a.jar $WEB/organizador/eventos/$E3` não contém
   `/editar`). Aos 45 s da compra de `T5`: `tk $T5` segue `cancelled`. `ci $E3 $C6` imprime
   `Evento cancelado` e `ci $E3 $C1` imprime `Ingresso inválido para este evento` (X-12).
   `dash $E3` imprime exatamente
   `Confirmados=0|Pendentes=0|Check-ins=0|Vagas disponíveis=0|Receita=R$ 0,00|Estornados=1`.
10. **Check-in anterior ao cancelamento não conta (X-11).** `E6=$(mk 2)`; `apibuy $E6 4000000000000001`;
    após 5 s `C=$($PSQL "select code from tickets where event_id='$E6'")`; `ci $E6 $C` imprime
    `Entrada liberada`; `dash $E6` mostra `Confirmados=1` e `Check-ins=1`. `cancel $E6` imprime `302`;
    em até 10 s `dash $E6` imprime
    `Confirmados=0|Pendentes=0|Check-ins=0|Vagas disponíveis=0|Receita=R$ 0,00|Estornados=1`.
11. **Rajada de 30 compras, duas rodadas (passo 15; X-9, F07-AC1).** `E4=$(mk 5 10,00)`;
    ```
    seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" \
      -X POST "$API/api/partner/events/$E4/purchases" \
      -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
      -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c
    ```
    imprime exatamente `25 409` e `5 202`. Em até 10 s `dash $E4` mostra `Confirmados=5` e
    `Vagas disponíveis=0` (e `Pendentes=0`, `Receita=R$ 50,00`). Repita com `E5=$(mk 5 10,00)`:
    o mesmo resultado.
12. **Mistura de portas e consistência com o banco (X-9, F07-AC1).** `E7=$(mk 6)`: duas compras pela
    vitrine (`curl -s -o /dev/null -b p.jar -d card=4000000000000001 $WEB/eventos/$E7/comprar`) e
    duas pela API (`apibuy $E7 4000000000000001`), mais uma pela API com `4000000000000002`
    (recusada). Após 6 s: `dash $E7` mostra `Confirmados=4|Pendentes=0|Check-ins=0|Vagas disponíveis=2|Receita=R$ 400,00|Estornados=0`,
    igual à consulta direta ao banco do item 6, com o recusado fora de todos os números.
13. **Atualiza ao recarregar e escapa texto (F07-AC3).** Duas leituras de `dash $E7` separadas por uma
    compra nova mostram a mudança sem reiniciar nada. Um evento criado com o nome
    `<script>x</script>` mostra, na página de gestão, `&lt;script&gt;` e nunca o `<script>` cru.
    O valor de Receita usa vírgula decimal e ponto de milhar (teste automatizado: `R$ 1.234,50`).
14. **API: autenticação e erros (passo 16).** Para cada rota (`GET $API/api/partner/events`,
    `POST $API/api/partner/events/$E1/purchases`, `GET $API/api/partner/tickets/$T2`), sem o cabeçalho
    e com `-H "X-Api-Key: errada"`: `curl -s -w ' %{http_code}\n'` imprime `{"error":"unauthorized"} 401`
    (6 execuções). `apibuy $E4 123` imprime `{"error":"invalid_request"} 422` (a validação vem antes da vaga);
    `tk tkt_inexistente` imprime `{"error":"ticket_not_found"}` seguido de `404` (`curl -s -w ' %{http_code}\n'`).
15. **Gates.** `./scripts/gates.sh` termina com código 0 e lista os testes de `test/dashboard/`
    (aritmética R$ 350,00, check-ins só de confirmados, cancelado com zeros e Estornados, vendas da
    API e da vitrine, preço mudado, posse, consistência aleatória com o banco).
16. **Encerrar.** `./scripts/down.sh`; `curl -s -o /dev/null -w '%{http_code}\n' $WEB/health` não
    responde 200; `docker ps` sem containers do projeto; `./scripts/up.sh` de novo sobe sem erro
    (seed idempotente) e `./scripts/down.sh` encerra.

## Cobertura dos critérios

| Critério | Itens |
|---|---|
| F07-AC1 (seis números seguem as definições) | 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 15 |
| F07-AC2 (receita com o preço de cada compra: R$ 350,00) | 6 |
| F07-AC3 (painel na página de gestão e só para o dono) | 1, 8, 13 |
| X-9 (F04→F07: API e vitrine somam no painel) | 3, 4, 5, 6, 11, 12 |
| X-10 (F05→F07: Entrada liberada aumenta Check-ins) | 7, 10 |
| X-11 (F06→F07: cancelamento zera e Estornados conta) | 9, 10 |
| X-12 (F06→F05: `Evento cancelado` no check-in; outro evento inválido) | 9 |
| X-13 (F06→F04: sai da listagem e compra dá 404 `event_not_available`) | 9 |
| Enunciado, passos 1 a 16 | 1 (1), 2 (2 a 4), 3 (5), 4 (6, 7), 5 (8), 6 (9), 7 (10), 8 (11), 9 (12 a 14), 11 (15), 14 (16) |
