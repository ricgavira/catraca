#!/usr/bin/env bash
# Fluxo do avaliador (passos 2 a 16 do enunciado) contra uma pilha já no ar.
#   ./scripts/up.sh && ./scripts/flow.sh
# Variáveis: WEB, API (padrão http://localhost:3000) e KEY (chave de parceiro de desenvolvimento).
# Só bash e curl (mais grep, sed, awk, sort, xargs e paste). Imprime uma linha PASS/FAIL por
# verificação e sai com código 1 na primeira falha. Usa nomes e e-mails únicos por execução,
# então pode rodar de novo no mesmo banco. Leva de 2 a 3 minutos por causa dos cartões lentos.
set -u

WEB=${WEB:-http://localhost:3000}
API=${API:-http://localhost:3000}
KEY=${KEY:-catraca-partner-dev-key}
RUN="$(date +%H%M%S)$RANDOM"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

CARD_FAST=4000000000000001   # confirma em poucos segundos
CARD_DECLINE_SLOW=4000000000000004   # recusa depois de mais de 30 s
CARD_APPROVE_SLOW=4000000000000003   # aprova depois de mais de 30 s
CARD_DECLINE=4000000000000002        # recusa em poucos segundos

# ---------- saída ----------
step() { printf '\n== %s\n' "$*"; }
note() { printf '      %s\n' "$*"; }
pass() { printf 'PASS  %s (esperado: %s)\n' "$1" "$2"; }
fail() { printf 'FAIL  %s\n      esperado: %s\n      obtido:   %s\n' "$1" "$2" "$3"; exit 1; }
check() { if [ "$2" = "$3" ]; then pass "$1" "$2"; else fail "$1" "$2" "$3"; fi; }
has() { case $3 in *"$2"*) pass "$1" "contém '$2'" ;; *) fail "$1" "contém '$2'" "$(printf %s "$3" | head -c 300)" ;; esac; }
hasnt() { case $3 in *"$2"*) fail "$1" "não contém '$2'" "contém" ;; *) pass "$1" "não contém '$2'" ;; esac; }

# Repete "$@" até a saída ser igual a $2 ou passar $3 segundos; depois confere.
poll() { # descrição esperado segundos comando...
  local desc=$1 want=$2 secs=$3 got end
  shift 3
  end=$(( $(date +%s) + secs ))
  while :; do
    got=$("$@")
    [ "$got" = "$want" ] && break
    [ "$(date +%s)" -ge "$end" ] && break
    sleep 0.5
  done
  check "$desc" "$want" "$got"
}
wait_until() { while [ "$(date +%s)" -lt "$1" ]; do sleep 0.5; done; }

# ---------- datas (GNU e BSD) ----------
fdate() { # dias a partir de hoje (pode ser negativo)
  date -d "$1 days" +%Y-%m-%dT20:00 2>/dev/null || date -v"${1}d" +%Y-%m-%dT20:00
}

# ---------- HTTP ----------
http() { curl -s --max-time 30 "$@"; }
code_of() { http -o /dev/null -w '%{http_code}' "$@"; }

login() { # jar email senha
  local c
  c=$(code_of -c "$TMP/$1.jar" --data-urlencode "email=$2" --data-urlencode "password=$3" "$WEB/entrar")
  check "login de $2" 302 "$c"
}

newev() { # jar nome lotação preço [dias]: imprime o id (vazio se rejeitado)
  http -i -b "$TMP/$1.jar" --data-urlencode "name=$2" --data-urlencode "startsAt=$(fdate "${5:-35}")" \
    --data-urlencode 'venue=Bar do Ze' -d "capacity=$3" --data-urlencode "price=$4" \
    "$WEB/organizador/eventos/novo" | tr -d '\r' | sed -n 's#^[Ll]ocation: /organizador/eventos/##p'
}
pub() { code_of -b "$TMP/$1.jar" -X POST "$WEB/organizador/eventos/$2/publicar"; }
mk() { # jar nome lotação preço: cria, publica e imprime o id
  local id
  id=$(newev "$@")
  [ -n "$id" ] && [ "$(pub "$1" "$id")" = 302 ] && echo "$id"
}
apibuy() { # evento cartão [e-mail]: "corpo código"
  http -w ' %{http_code}' -X POST "$API/api/partner/events/$1/purchases" \
    -H "X-Api-Key: $KEY" -H 'Content-Type: application/json' \
    -d "{\"buyerEmail\":\"${3:-api$RUN@example.com}\",\"cardNumber\":\"$2\"}"
}
jfield() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p"; }
body_of() { printf %s "${1% *}"; }
status_of() { printf %s "${1##* }"; }
tk() { http -H "X-Api-Key: $KEY" "$API/api/partner/tickets/$1"; }
tkstatus() { tk "$1" | jfield status; }
events_json() { http -H "X-Api-Key: $KEY" "$API/api/partner/events"; }
seats() { events_json | grep -o "{[^{}]*\"id\":\"$1\"[^{}]*}"; }
avail() { seats "$1" | sed -n 's/.*"availableSeats":\([0-9]*\).*/\1/p'; }
id_by_name() { events_json | grep -o "{[^{}]*\"name\":\"$1\"[^{}]*}" | jfield id; }
dash() { # evento [jar]
  http -b "$TMP/${2:-a}.jar" "$WEB/organizador/eventos/$1" \
    | sed -n 's#.*<dt>\([^<]*\)</dt><dd data-metric="[a-z]*">\([^<]*\)</dd>.*#\1=\2#p' | paste -sd'|' -
}
ci() { # evento código [jar]
  http -b "$TMP/${3:-a}.jar" --data-urlencode "code=$2" "$WEB/organizador/eventos/$1/checkin" \
    | sed -n 's#.*data-checkin-status="[a-z]*"><strong>\([^<]*\)</strong>.*#\1#p'
}
cancel() { code_of -b "$TMP/${2:-a}.jar" -d confirm=sim "$WEB/organizador/eventos/$1/cancelar"; }
# Parte o HTML em um pedaço por linha, terminando em $1 (nome de tag de fechamento).
split_after() { tr '\n' ' ' | sed "s#$1#&\\
#g"; }
vitrine_of() { # nome [jar]: o cartão do evento na vitrine
  if [ -n "${2:-}" ]; then http -b "$TMP/$2.jar" "$WEB/"; else http "$WEB/"; fi \
    | split_after '</article>' | grep -F "$1"
}
meus() { # nome jar: "status|código" do ingresso do evento
  http -b "$TMP/$2.jar" "$WEB/meus-ingressos" | split_after '</tr>' | grep -F "$1" \
    | sed -n 's#.*data-status="\([a-z]*\)".*<code>\([^<]*\)</code>.*#\1|\2#p'
}

DASH0='Confirmados=0|Pendentes=0|Check-ins=0|Vagas disponíveis=%s|Receita=R$ 0,00|Estornados=0'

printf 'Catraca: fluxo do avaliador (execução %s)\nWEB=%s API=%s\n' "$RUN" "$WEB" "$API"
[ "$(code_of "$WEB/health")" = 200 ] || fail 'pilha no ar' "GET $WEB/health = 200" 'sem resposta; rode ./scripts/up.sh'

# ---------- passo 2 ----------
step 'Passo 2: E1 sem publicar fica fora da vitrine e da API'
login a org-a@catraca.test catraca123
login b org-b@catraca.test catraca123
login p participante@catraca.test catraca123
NAME1="Fluxo $RUN E1"
E1=$(newev a "$NAME1" 2 '100,00')
check 'organizador A cria E1 (lotação 2, R$ 100,00)' 1 "$([ -n "$E1" ] && echo 1 || echo 0)"
note "E1=$E1"
hasnt 'vitrine deslogada não mostra E1' "$NAME1" "$(http "$WEB/")"
hasnt 'listagem da API não mostra E1' "$E1" "$(events_json)"

# ---------- passo 3 ----------
step 'Passo 3: data de ontem é rejeitada'
PAST="Fluxo $RUN Passado"
check 'criar evento com a data de ontem responde 422' 422 \
  "$(code_of -b "$TMP/a.jar" --data-urlencode "name=$PAST" --data-urlencode "startsAt=$(fdate -1)" \
    --data-urlencode 'venue=Bar' -d capacity=2 --data-urlencode 'price=100,00' "$WEB/organizador/eventos/novo")"
hasnt 'lista do organizador não tem o evento rejeitado' "$PAST" "$(http -b "$TMP/a.jar" "$WEB/organizador")"

# ---------- passo 4 ----------
step 'Passo 4: publicar E1'
check 'publicar E1 responde 302' 302 "$(pub a "$E1")"
has 'vitrine mostra E1' "$NAME1" "$(http "$WEB/")"
has 'API lista E1 com availableSeats 2' '"availableSeats":2' "$(seats "$E1")"
has 'API lista E1 com priceCents 10000' '"priceCents":10000' "$(seats "$E1")"

# ---------- passo 5 ----------
step 'Passo 5: participante novo compra E1 pela vitrine (cartão ...0001)'
EMAIL="novo$RUN@example.com"
check 'cadastro pela interface responde 302' 302 \
  "$(code_of -c "$TMP/n.jar" --data-urlencode 'name=Participante Novo' --data-urlencode "email=$EMAIL" -d password=senha12345 "$WEB/cadastro")"
check 'compra pela vitrine responde 302' 302 \
  "$(code_of -b "$TMP/n.jar" -d "card=$CARD_FAST" "$WEB/eventos/$E1/comprar")"
MY=$(meus "$NAME1" n)
check 'Meus ingressos: ingresso pendente' pending "${MY%%|*}"
C1=${MY#*|}
note "C1=$C1"
my_status() { meus "$NAME1" n | cut -d'|' -f1; }
poll 'Meus ingressos: confirmado em até 5 s' confirmed 5 my_status

# ---------- passo 6 ----------
step 'Passo 6: compra lenta pela API (cartão ...0004)'
T2START=$(date +%s)
R=$(apibuy "$E1" "$CARD_DECLINE_SLOW" t2@example.com)
check 'compra pela API responde 202' 202 "$(status_of "$R")"
check 'status pending' pending "$(body_of "$R" | jfield status)"
T2=$(body_of "$R" | jfield ticketId)
C2=$(body_of "$R" | jfield code)
note "T2=$T2 C2=$C2"
check 'E1 com availableSeats 0' 0 "$(avail "$E1")"

# ---------- passo 7 ----------
step 'Passo 7: antes de 30 s, esgotado na API e na vitrine'
R=$(apibuy "$E1" "$CARD_FAST" t2b@example.com)
check 'compra pela API responde 409' 409 "$(status_of "$R")"
check 'erro sold_out' sold_out "$(body_of "$R" | jfield error)"
has 'vitrine exibe Ingressos esgotados para o participante' 'Ingressos esgotados' "$(vitrine_of "$NAME1" n)"
[ $(( $(date +%s) - T2START )) -lt 30 ] || fail 'passo 7 antes de 30 s da compra de T2' '< 30 s' "$(( $(date +%s) - T2START )) s"

# ---------- passo 8 ----------
step 'Passo 8: aos 45 s, T2 recusado e a vaga volta'
note "esperando até 45 s da compra de T2 ($(( T2START + 45 - $(date +%s) )) s)"
wait_until $(( T2START + 45 ))
check 'T2 está declined' declined "$(tkstatus "$T2")"
check 'E1 volta a ter availableSeats 1' 1 "$(avail "$E1")"
R=$(apibuy "$E1" "$CARD_FAST" t3@example.com)
check 'compra T3 pela API responde 202' 202 "$(status_of "$R")"
T3=$(body_of "$R" | jfield ticketId)
poll 'T3 confirmed em até 5 s' confirmed 5 tkstatus "$T3"

# ---------- passo 9 ----------
step 'Passo 9: edição de E1 e painel'
EDIT() { code_of -b "$TMP/a.jar" --data-urlencode "name=$NAME1" --data-urlencode "startsAt=$(fdate 35)" \
  --data-urlencode 'venue=Bar do Ze' -d "capacity=$1" --data-urlencode "price=$2" "$WEB/organizador/eventos/$E1/editar"; }
check 'reduzir a lotação para 1 é rejeitado (422)' 422 "$(EDIT 1 '100,00')"
check 'preço R$ 150,00 e lotação 3 são aceitos (302)' 302 "$(EDIT 3 '150,00')"
R=$(apibuy "$E1" "$CARD_FAST" t4@example.com)
check 'compra T4 pela API responde 202' 202 "$(status_of "$R")"
T4=$(body_of "$R" | jfield ticketId)
poll 'T4 confirmed em até 5 s' confirmed 5 tkstatus "$T4"
check 'painel de E1' 'Confirmados=3|Pendentes=0|Check-ins=0|Vagas disponíveis=0|Receita=R$ 350,00|Estornados=0' "$(dash "$E1")"

# ---------- passo 10 ----------
step 'Passo 10: check-in de E1'
check 'C1: entrada liberada' 'Entrada liberada' "$(ci "$E1" "$C1")"
check 'C1 de novo: já utilizado' 'Ingresso já utilizado' "$(ci "$E1" "$C1")"
check 'C2 (recusado): não confirmado' 'Ingresso não confirmado' "$(ci "$E1" "$C2")"
check 'ZZZZZZZZ: inválido para este evento' 'Ingresso inválido para este evento' "$(ci "$E1" ZZZZZZZZ)"
check 'painel de E1 com Check-ins 1' 'Confirmados=3|Pendentes=0|Check-ins=1|Vagas disponíveis=0|Receita=R$ 350,00|Estornados=0' "$(dash "$E1")"
URL1="$WEB/organizador/eventos/$E1"

# ---------- passo 11 ----------
step 'Passo 11: isolamento entre organizadores, participante e visitante'
hasnt 'lista do organizador B não mostra E1' "$NAME1" "$(http -b "$TMP/b.jar" "$WEB/organizador")"
check 'B abrindo a página de gestão de E1: 404' 404 "$(code_of -b "$TMP/b.jar" "$URL1")"
PAGE=$(http -b "$TMP/b.jar" "$URL1")
for s in "$NAME1" Confirmados Receita data-metric; do hasnt "página de E1 para B não traz '$s'" "$s" "$PAGE"; done
check 'participante da seed abrindo a página de gestão: 403' 403 "$(code_of -b "$TMP/p.jar" "$URL1")"
PAGE=$(http -b "$TMP/p.jar" "$URL1")
hasnt 'página de E1 para o participante não traz o nome' "$NAME1" "$PAGE"
hasnt 'página de E1 para o participante não traz o painel' data-metric "$PAGE"
check 'visitante abrindo a página de gestão: 302 para /entrar' '302 /entrar' \
  "$(http -i "$URL1" | tr -d '\r' | awk 'NR==1{c=$2} tolower($1)=="location:"{l=$2} END{print c" "l}')"
NAME2="Fluxo $RUN E2"
E2=$(mk b "$NAME2" 1 '20,00')
check 'B cria e publica E2 (lotação 1, R$ 20,00)' 1 "$([ -n "$E2" ] && echo 1 || echo 0)"
check 'id de E2 aparece na listagem da API' "$E2" "$(id_by_name "$NAME2")"
R=$(apibuy "$E2" "$CARD_FAST" e2@example.com)
check 'compra de E2 pela API responde 202' 202 "$(status_of "$R")"
C3=$(body_of "$R" | jfield code)
note "C3=$C3"
check 'A confere C3 em E1: inválido para este evento' 'Ingresso inválido para este evento' "$(ci "$E1" "$C3")"
check 'painel de E1 continua com Check-ins 1' 'Confirmados=3|Pendentes=0|Check-ins=1|Vagas disponíveis=0|Receita=R$ 350,00|Estornados=0' "$(dash "$E1")"

# ---------- passo 12 ----------
step 'Passo 12: E3 com duas compras e cancelamento antes de 30 s'
NAME3="Fluxo $RUN E3"
E3=$(mk a "$NAME3" 5 '50,00')
check 'A cria e publica E3 (lotação 5, R$ 50,00)' 1 "$([ -n "$E3" ] && echo 1 || echo 0)"
check 'página de gestão de E3 aberta' 'Vagas disponíveis=5' "$(dash "$E3" | sed 's/.*\(Vagas disponíveis=[0-9]*\).*/\1/')"
T5START=$(date +%s)
R=$(apibuy "$E3" "$CARD_APPROVE_SLOW" t5@example.com)
check 'compra T5 (cartão ...0003) responde 202' 202 "$(status_of "$R")"
T5=$(body_of "$R" | jfield ticketId)
R=$(apibuy "$E3" "$CARD_FAST" t6@example.com)
check 'compra T6 (cartão ...0001) responde 202' 202 "$(status_of "$R")"
T6=$(body_of "$R" | jfield ticketId)
C6=$(body_of "$R" | jfield code)
note "T5=$T5 T6=$T6 C6=$C6"
poll 'T6 confirmed em até 5 s' confirmed 5 tkstatus "$T6"
[ $(( $(date +%s) - T5START )) -lt 30 ] || fail 'cancelar antes de 30 s da compra de T5' '< 30 s' "$(( $(date +%s) - T5START )) s"
check 'cancelar E3 responde 302' 302 "$(cancel "$E3")"
CANCELLED_AT=$(date +%s)

# ---------- passo 13 ----------
step 'Passo 13: efeitos do cancelamento'
hasnt 'vitrine não mostra E3' "$NAME3" "$(http "$WEB/")"
hasnt 'listagem da API não mostra E3' "$E3" "$(events_json)"
R=$(apibuy "$E3" "$CARD_FAST" t7@example.com)
check 'compra de E3 pela API responde 404' 404 "$(status_of "$R")"
check 'erro event_not_available' event_not_available "$(body_of "$R" | jfield error)"
poll 'T6 refunded em até 10 s' refunded $(( 10 - ( $(date +%s) - CANCELLED_AT ) )) tkstatus "$T6"
poll 'T5 cancelled em até 10 s' cancelled $(( 10 - ( $(date +%s) - CANCELLED_AT ) )) tkstatus "$T5"
hasnt 'página de gestão de E3 sem formulário de edição' '/editar' "$(http -b "$TMP/a.jar" "$WEB/organizador/eventos/$E3")"

# ---------- passo 14 ----------
step 'Passo 14: aos 45 s, T5 segue cancelado'
note "esperando até 45 s da compra de T5 ($(( T5START + 45 - $(date +%s) )) s)"
wait_until $(( T5START + 45 ))
check 'T5 continua cancelled' cancelled "$(tkstatus "$T5")"
check 'check-in de C6 em E3: Evento cancelado' 'Evento cancelado' "$(ci "$E3" "$C6")"
check 'painel de E3' 'Confirmados=0|Pendentes=0|Check-ins=0|Vagas disponíveis=0|Receita=R$ 0,00|Estornados=1' "$(dash "$E3")"

# ---------- passo 15 ----------
step 'Passo 15: duas rajadas de 30 compras simultâneas (lotação 5)'
burst() { # evento
  seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w '%{http_code}\n' \
    -X POST "$API/api/partner/events/$1/purchases" \
    -H "X-Api-Key: $KEY" -H 'Content-Type: application/json' \
    -d "{\"buyerEmail\":\"carga$RUN-{}@example.com\",\"cardNumber\":\"$CARD_FAST\"}" \
    | sort | uniq -c | sed 's/^ *//' | paste -sd'|' -
}
for N in 4 5; do
  EN=$(mk a "Fluxo $RUN E$N" 5 '10,00')
  check "A cria e publica E$N (lotação 5, R\$ 10,00)" 1 "$([ -n "$EN" ] && echo 1 || echo 0)"
  check "E$N: 5 respostas 202 e 25 respostas 409" '5 202|25 409' "$(burst "$EN")"
  poll "painel de E$N em até 10 s" 'Confirmados=5|Pendentes=0|Check-ins=0|Vagas disponíveis=0|Receita=R$ 50,00|Estornados=0' 10 dash "$EN"
done

# ---------- passo 16 ----------
step 'Passo 16: autenticação e erros da API'
BADBODY="{\"buyerEmail\":\"x$RUN@example.com\",\"cardNumber\":\"$CARD_FAST\"}"
for variant in sem_cabecalho chave_errada; do
  H=(-H 'X-Probe: 1')
  [ "$variant" = chave_errada ] && H=(-H 'X-Api-Key: errada')
  R=$(http -w ' %{http_code}' "${H[@]}" "$API/api/partner/events")
  check "GET /events ($variant)" '{"error":"unauthorized"} 401' "$R"
  R=$(http -w ' %{http_code}' "${H[@]}" -X POST -H 'Content-Type: application/json' -d "$BADBODY" "$API/api/partner/events/$E1/purchases")
  check "POST /events/:id/purchases ($variant)" '{"error":"unauthorized"} 401' "$R"
  R=$(http -w ' %{http_code}' "${H[@]}" "$API/api/partner/tickets/$T2")
  check "GET /tickets/:id ($variant)" '{"error":"unauthorized"} 401' "$R"
done
R=$(apibuy "$E1" 123 x@example.com)
check 'cardNumber 123 responde 422' 422 "$(status_of "$R")"
check 'erro invalid_request' invalid_request "$(body_of "$R" | jfield error)"
R=$(http -w ' %{http_code}' -H "X-Api-Key: $KEY" "$API/api/partner/tickets/tkt_inexistente")
check 'ticketId inexistente responde 404' 404 "$(status_of "$R")"
check 'erro ticket_not_found' ticket_not_found "$(body_of "$R" | jfield error)"

printf '\nTodos os passos (2 a 16) passaram. Execução %s.\n' "$RUN"
