# F05: contrato de avaliação

## Pré-requisitos de ambiente
- Linux (ou WSL) ou macOS com Docker (Compose v2 com `--wait`), Git, `curl` e `xargs`.
- Porta 3000 livre. Clone limpo do commit avaliado; comandos na raiz. Nenhuma variável de
  ambiente nem chave de pagamento; `GATEWAY_DELAY_SCALE` **não** definido (atrasos reais).
- Banco vazio: `docker compose down -v`, depois `./scripts/up.sh`.
- Os itens rodam na ordem e dividem o estado. `WEB=http://localhost:3000`.
  `PSQL="docker compose exec -T db psql -U catraca -d catraca -Atc"`.
- Entradas: `curl -s -c a.jar -d email=org-a@catraca.test -d password=catraca123 $WEB/entrar`;
  o mesmo com `org-b@catraca.test` e `-c b.jar`, e com `participante@catraca.test` e `-c p.jar`.
- Funções de apoio:
  ```
  mk() { id=$(curl -s -i -b a.jar --data-urlencode "name=Show $RANDOM" -d startsAt=2030-01-15T20:00 \
    --data-urlencode 'venue=Bar do Zé' -d capacity=$1 --data-urlencode 'price=100,00' \
    $WEB/organizador/eventos/novo | tr -d '\r' | sed -n 's#^[Ll]ocation: /organizador/eventos/##p');
    curl -s -o /dev/null -b a.jar -X POST $WEB/organizador/eventos/$id/publicar; echo $id; }
  buy() { curl -s -o /dev/null -w '%{http_code}\n' -b p.jar -d card=$2 $WEB/eventos/$1/comprar; }
  last() { $PSQL "select id from tickets where event_id='$1' order by created_at desc limit 1"; }
  code() { $PSQL "select code from tickets where id='$1'"; }
  ci() { curl -s -b a.jar --data-urlencode "code=$2" $WEB/organizador/eventos/$1/checkin; }
  ```
  `mk N` cria e publica um evento de lotação N (preço 100,00) e imprime o id.
- Ingressos pelo fluxo web da F03 (cartões de teste): **confirmado** = `buy $ID 4000000000000001`
  e esperar até 5 s; **pendente** = `buy $ID 4000000000000004` (fica `pending` por 31 a 39 s:
  use o código logo após a compra); **recusado** = `buy $ID 4000000000000002` e esperar até 5 s.
- Situação de um ingresso: `$PSQL "select status from tickets where id='$T'"`.

## Preparação
`ID=$(mk 10)`, `OTHER=$(mk 10)`. Compre em `$ID`: `buy $ID 4000000000000001` (guarde
`TC=$(last $ID)`, `CC=$(code $TC)`), `buy $ID 4000000000000002` (`TD`, `CD`) e
`buy $ID 4000000000000004` (`TP`, `CP`, ainda pendente). Compre em `$OTHER`
`buy $OTHER 4000000000000001` (`TO`, `CO`). Aguarde 5 s: `TC` é `confirmed`, `TD` é `declined`,
`TP` segue `pending` (itens 5 e 6 devem rodar em até 30 s da compra do `TP`).

## Itens

1. **Seção na página de gestão (X-5).** `curl -s -b a.jar $WEB/organizador/eventos/$ID` contém
   `data-section="checkin"`, um formulário com `action="/organizador/eventos/$ID/checkin"` e
   um campo `name="code"`.
2. **Só o dono, só organizador (X-5).** `curl -s -o /dev/null -w '%{http_code}\n' -b b.jar --data-urlencode "code=$CC" $WEB/organizador/eventos/$ID/checkin`
   (outro organizador) imprime `404`, e o corpo não contém o código nem o nome do evento.
   O mesmo com `$WEB/organizador/eventos/inexistente/checkin` imprime `404` com corpo igual.
   Visitante (`curl -s -i --data-urlencode "code=$CC" ...`) responde `302` para `/entrar`; com
   `-b p.jar` (participante) responde `403`. Em todos,
   `$PSQL "select count(*) from tickets where checked_in_at is not null"` imprime `0`.
3. **Código inexistente (R10 regra 1).** `ci $ID ZZZZZZZZ` responde `200` e contém exatamente
   `Ingresso inválido para este evento`.
4. **Código de outro evento (R10 regra 1).** `ci $ID $CO` contém `Ingresso inválido para este evento`
   e `$PSQL "select checked_in_at is null from tickets where id='$TO'"` imprime `t`.
5. **Pendente não libera (R10 regra 3, X-6).** `ci $ID $CP` contém `Ingresso não confirmado`.
6. **Recusado não libera (R10 regra 3, X-6).** `ci $ID $CD` contém `Ingresso não confirmado`.
7. **Confirmado libera (R10 regra 5, X-6).** `ci $ID $CC` contém `Entrada liberada` e
   `$PSQL "select checked_in_at is not null from tickets where id='$TC'"` imprime `t`.
8. **Segundo uso (R10 regra 4).** `ci $ID $CC` contém `Ingresso já utilizado`; o
   `checked_in_at` não muda (`$PSQL "select checked_in_at from tickets where id='$TC'"` igual
   ao lido logo após o item 7).
9. **Minúsculas e espaços (F05-AC3).** Compre outro confirmado em `$ID` (`buy $ID 4000000000000001`,
   `T9=$(last $ID)`, espere 5 s, `C9=$(code $T9)`). `ci $ID " $(echo $C9 | tr A-Z a-z) "`
   (minúsculas com espaços nas pontas) contém `Entrada liberada`.
10. **Simultâneo (F05-AC2).** Outro confirmado (`T10`, `C10`, após 5 s). Dispare 10 pedidos ao
    mesmo tempo:
    `seq 10 | xargs -P10 -I{} curl -s -b a.jar --data-urlencode "code=$C10" $WEB/organizador/eventos/$ID/checkin | grep -o 'Entrada liberada\|Ingresso já utilizado' | sort | uniq -c`
    imprime `1 Entrada liberada` e `9 Ingresso já utilizado`.
11. **Evento cancelado (R10 regra 2, F05-AC1).** `$PSQL "update events set cancelled_at=now() where id='$ID'"`
    (ou a ação de cancelar da F06, se presente). `ci $ID $CC` e `ci $ID $CP` contêm `Evento cancelado`;
    `ci $ID $CO` e `ci $ID ZZZZZZZZ` continuam `Ingresso inválido para este evento`. O GET da
    página de gestão ainda tem o campo `name="code"`.
12. **Ordem das regras (R10, F05-AC1).** Ainda no evento cancelado:
    `$PSQL "update tickets set status='refunded' where id='$TC'"` e `ci $ID $CC` contém
    `Evento cancelado` (regra 2 antes da 3 e da 4).
13. **Escape.** `ci $OTHER '<script>alert(1)</script>'` contém `Ingresso inválido para este evento`
    e **não** contém `<script>alert(1)</script>` cru (aparece como `&lt;script&gt;`).

## Mapa de critérios

| Critério | Itens |
|---|---|
| F05-AC1 (cinco mensagens, na ordem) | 3, 4, 5, 6, 7, 8, 11, 12 |
| F05-AC2 (simultâneo libera uma entrada) | 10 |
| F05-AC3 (minúsculas e espaços) | 9 |
| X-5 (só o dono, na página de gestão) | 1, 2 |
| X-6 (confirmado libera; pendente ou recusado não) | 5, 6, 7 |
