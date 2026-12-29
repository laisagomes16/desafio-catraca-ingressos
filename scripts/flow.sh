#!/usr/bin/env bash
# Executa o "Fluxo do avaliador" do brief (passos 2–16) contra o produto no ar, com curl.
# Uso: bash scripts/up.sh && bash scripts/flow.sh      (leva ~3 min por causa das esperas de 45 s)
# Variáveis: WEB, API, KEY (padrões do README).
set -uo pipefail
WEB=${WEB:-http://localhost:3000}
API=${API:-http://localhost:3000}
KEY=${KEY:-catraca-parceiro-demo-2026}
PASS=0; FAIL=0
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

ok()   { PASS=$((PASS+1)); echo "  ✔ $*"; }
bad()  { FAIL=$((FAIL+1)); echo "  ✖ $*"; }
check(){ local desc=$1; shift; if "$@"; then ok "$desc"; else bad "$desc"; fi; }
step() { echo; echo "== $*"; }
has()  { grep -q -- "$2" <<<"$1"; }          # texto padrão
hasnt(){ ! grep -q -- "$2" <<<"$1"; }
json() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s);const r=(new Function("v","return "+process.argv[1]))(v);console.log(typeof r==="object"?JSON.stringify(r):r)})' "$1"; }
day()  { node -e 'const d=new Date(Date.now()+Number(process.argv[1])*864e5-3*36e5);console.log(d.toISOString().slice(0,10)+"T21:00")' -- "$1"; }
flat() { tr -d '\r' | tr '\n' ' ' | sed 's/ *$//'; }   # junta linhas (e remove \r do Windows)

login() { # jar email senha
  curl -s -o /dev/null -c "$TMP/$1" -X POST --data-urlencode "email=$2" --data-urlencode "password=$3" "$WEB/login"
}
web()  { curl -s -b "$TMP/$1" "${@:2}"; }                       # jar, args…
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
create_event() { # jar nome lotação preço dias → id
  local loc
  loc=$(curl -s -o /dev/null -w '%{redirect_url}' -b "$TMP/$1" -X POST \
    --data-urlencode "name=$2" --data-urlencode "startsAt=$(day "${5:-30}")" --data-urlencode "venue=Casa de Shows" \
    --data-urlencode "capacity=$3" --data-urlencode "price=$4" "$WEB/org/events")
  echo "${loc##*/}"
}
publish() { curl -s -o /dev/null -b "$TMP/$1" -X POST "$WEB/org/events/$2/publish"; }
api_events() { curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events"; }
seats() { api_events | json "(v.find(e=>e.id==='$1')||{}).availableSeats"; }
in_list() { api_events | json "v.some(e=>e.id==='$1')"; }
buy() { # evento cartão email → corpo + status na última linha
  curl -s -w '\n%{http_code}' -X POST "$API/api/partner/events/$1/purchases" -H "X-Api-Key: $KEY" \
    -H 'Content-Type: application/json' -d "{\"buyerEmail\":\"$3\",\"cardNumber\":\"$2\"}"
}
tstatus() { curl -s -H "X-Api-Key: $KEY" "$API/api/partner/tickets/$1" | json 'v.status'; }
metric() { web A "$WEB/org/events/$1" | grep -o "data-metric=\"$2\">[^<]*" | sed 's/.*>//'; }
checkin() { web A -X POST --data-urlencode "code=$2" "$WEB/org/events/$1/checkin"; }
wait_status() { # ticket status segundos
  local i; for ((i=0; i<$3*2; i++)); do [[ $(tstatus "$1") == "$2" ]] && return 0; sleep 0.5; done; return 1
}

SUF=$(date +%s)
login A organizador.a@catraca.dev catraca123
login B organizador.b@catraca.dev catraca123
login P participante@catraca.dev catraca123

step "2. E1 rascunho fora da vitrine e da API"
E1=$(create_event A "E1 Jazz $SUF" 2 "100,00" 30)
check "E1 criado ($E1)" test -n "$E1"
check "vitrine não mostra E1" hasnt "$(curl -s $WEB/)" "E1 Jazz $SUF"
check "API não lista E1" test "$(in_list "$E1")" = false

step "3. data de ontem rejeitada"
r=$(curl -s -o /dev/null -w '%{http_code}' -b "$TMP/A" -X POST --data-urlencode "name=Ontem $SUF" \
  --data-urlencode "startsAt=$(day -1)" --data-urlencode venue=X --data-urlencode capacity=1 --data-urlencode price=10 "$WEB/org/events")
check "criação com data passada → 422 ($r)" test "$r" = 422

step "4. publicar E1"
publish A "$E1"
check "vitrine mostra E1" has "$(curl -s $WEB/)" "E1 Jazz $SUF"
check "API: availableSeats 2 e priceCents 10000" test "$(api_events | json "(e=>e&&e.availableSeats+'/'+e.priceCents)(v.find(e=>e.id==='$E1'))")" = "2/10000"

step "5. participante novo compra na vitrine (0001)"
curl -s -o /dev/null -c "$TMP/N" -X POST --data-urlencode "name=Novo $SUF" --data-urlencode "email=novo$SUF@example.com" \
  --data-urlencode password=segredo1 "$WEB/signup"
check "compra web → 303" test "$(code -b "$TMP/N" -X POST -d cardNumber=4000000000000001 "$WEB/events/$E1/purchase")" = 303
check "Meus ingressos: pendente" has "$(web N $WEB/me/tickets)" pendente
C1=$(web N "$WEB/me/tickets" | grep -o 'data-ticket-code="[A-Z0-9]*"' | head -1 | cut -d'"' -f2)
ok_conf=1; for i in $(seq 1 12); do web N "$WEB/me/tickets" | grep -q confirmado && { ok_conf=0; break; }; sleep 0.5; done
check "confirmado em ≤ 6 s (C1=$C1)" test $ok_conf = 0

step "6. compra pela API (0004)"
out=$(buy "$E1" 4000000000000004 "t2@example.com"); T2_AT=$(date +%s)
check "202 pending" has "$out" '"status":"pending"'
check "status HTTP 202" test "$(tail -1 <<<"$out")" = 202
T2=$(head -1 <<<"$out" | json v.ticketId); C2=$(head -1 <<<"$out" | json v.code)
check "availableSeats 0" test "$(seats "$E1")" = 0

step "7. esgotado antes de 30 s"
out=$(buy "$E1" 4000000000000001 "t3a@example.com")
check "409 sold_out" test "$(flat <<<"$out")" = '{"error":"sold_out"} 409'
check "vitrine: Ingressos esgotados" has "$(web N $WEB/events/$E1)" "Ingressos esgotados"

step "8. após 45 s T2 declined; T3 confirma"
sleep $((45 - ($(date +%s) - T2_AT)))
check "T2 declined" test "$(tstatus "$T2")" = declined
check "availableSeats 1" test "$(seats "$E1")" = 1
T3=$(buy "$E1" 4000000000000001 "t3@example.com" | head -1 | json v.ticketId)
check "T3 confirmed em ≤ 6 s" wait_status "$T3" confirmed 6

step "9. lotação e preço; painel"
r=$(curl -s -o /dev/null -w '%{http_code}' -b "$TMP/A" -X POST --data-urlencode "name=E1 Jazz $SUF" --data-urlencode "startsAt=$(day 30)" \
  --data-urlencode "venue=Casa de Shows" --data-urlencode capacity=1 --data-urlencode "price=100,00" "$WEB/org/events/$E1")
check "reduzir para 1 → 422 ($r)" test "$r" = 422
r=$(curl -s -o /dev/null -w '%{http_code}' -b "$TMP/A" -X POST --data-urlencode "name=E1 Jazz $SUF" --data-urlencode "startsAt=$(day 30)" \
  --data-urlencode "venue=Casa de Shows" --data-urlencode capacity=3 --data-urlencode "price=150,00" "$WEB/org/events/$E1")
check "preço 150 e lotação 3 → 303 ($r)" test "$r" = 303
T4=$(buy "$E1" 4000000000000001 "t4@example.com" | head -1 | json v.ticketId)
check "T4 confirmed" wait_status "$T4" confirmed 6
check "painel: Confirmados 3" test "$(metric "$E1" confirmed)" = 3
check "painel: Pendentes 0" test "$(metric "$E1" pending)" = 0
check "painel: Check-ins 0" test "$(metric "$E1" checkins)" = 0
check "painel: Vagas disponíveis 0" test "$(metric "$E1" available)" = 0
check "painel: Receita R\$ 350,00" test "$(metric "$E1" revenue)" = 'R$ 350,00'
check "painel: Estornados 0" test "$(metric "$E1" refunded)" = 0

step "10. check-in"
check "C1 → Entrada liberada" has "$(checkin $E1 $C1)" "Entrada liberada"
check "C1 → Ingresso já utilizado" has "$(checkin $E1 $C1)" "Ingresso já utilizado"
check "C2 → Ingresso não confirmado" has "$(checkin $E1 $C2)" "Ingresso não confirmado"
check "ZZZZZZZZ → Ingresso inválido" has "$(checkin $E1 ZZZZZZZZ)" "Ingresso inválido para este evento"
check "painel: Check-ins 1" test "$(metric "$E1" checkins)" = 1

step "11. isolamento (R13)"
check "lista de B não mostra E1" hasnt "$(web B $WEB/org)" "E1 Jazz $SUF"
pageB=$(web B "$WEB/org/events/$E1")
check "URL de E1 como B não mostra nome" hasnt "$pageB" "E1 Jazz $SUF"
check "URL de E1 como B não mostra código nem receita" bash -c '! grep -qE "$1|350,00" <<<"$2"' _ "$C1" "$pageB"
E2=$(create_event B "E2 B $SUF" 1 "20,00" 30); publish B "$E2"
check "E2 na API" test "$(in_list "$E2")" = true
C3=$(buy "$E2" 4000000000000001 "c3@example.com" | head -1 | json v.code)
pageP=$(web P "$WEB/org/events/$E1"); pageV=$(curl -s "$WEB/org/events/$E1")
check "participante não vê E1" hasnt "$pageP" "E1 Jazz $SUF"
check "visitante não vê E1" hasnt "$pageV" "E1 Jazz $SUF"
check "C3 no check-in de E1 → inválido" has "$(checkin $E1 $C3)" "Ingresso inválido para este evento"

step "12–14. cancelamento de E3"
E3=$(create_event A "E3 Cancel $SUF" 5 "50,00" 30); publish A "$E3"
T5=$(buy "$E3" 4000000000000003 "t5@example.com" | head -1 | json v.ticketId); T5_AT=$(date +%s)
out=$(buy "$E3" 4000000000000001 "t6@example.com" | head -1); T6=$(json v.ticketId <<<"$out"); C6=$(json v.code <<<"$out")
check "T6 confirmed" wait_status "$T6" confirmed 6
check "cancelar → 303" test "$(code -b "$TMP/A" -X POST "$WEB/org/events/$E3/cancel")" = 303
check "E3 fora da vitrine" hasnt "$(curl -s $WEB/)" "E3 Cancel $SUF"
check "E3 fora da API" test "$(in_list "$E3")" = false
check "compra em E3 → 404 event_not_available" test "$(buy "$E3" 4000000000000001 x@example.com | flat)" = '{"error":"event_not_available"} 404'
check "T6 refunded em ≤ 10 s" wait_status "$T6" refunded 10
check "T5 cancelled em ≤ 10 s" wait_status "$T5" cancelled 10
check "gestão de E3 sem edição" hasnt "$(web A $WEB/org/events/$E3)" "action=\"/org/events/$E3\""
sleep $((45 - ($(date +%s) - T5_AT)))
check "T5 continua cancelled após 45 s" test "$(tstatus "$T5")" = cancelled
check "C6 → Evento cancelado" has "$(checkin $E3 $C6)" "Evento cancelado"
for m in confirmed:0 pending:0 checkins:0 available:0 "revenue:R\$ 0,00" refunded:1; do
  check "painel E3: ${m%%:*} = ${m#*:}" test "$(metric "$E3" "${m%%:*}")" = "${m#*:}"
done

step "15. rajada concorrente (2 rodadas)"
for round in E4 E5; do
  EV=$(create_event A "$round Carga $SUF" 5 "10,00" 30); publish A "$EV"
  res=$(seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -X POST "$API/api/partner/events/$EV/purchases" \
    -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d "{\"buyerEmail\":\"carga{}@example.com\",\"cardNumber\":\"4000000000000001\"}" | tr -d '\r' | sort | uniq -c | flat | tr -s ' ' | sed 's/^ //')
  check "$round: 5×202 e 25×409 ($res)" test "$res" = "5 202 25 409"
  sleep 6
  check "$round painel: Confirmados 5 / Vagas 0" test "$(metric "$EV" confirmed)/$(metric "$EV" available)" = "5/0"
done

step "16. erros da API"
for path in "GET /api/partner/events" "POST /api/partner/events/$E1/purchases" "GET /api/partner/tickets/$T2"; do
  m=${path%% *}; p=${path#* }
  r1=$(curl -s -w ' %{http_code}' -X "$m" -H 'Content-Type: application/json' -d '{}' "$API$p")
  r2=$(curl -s -w ' %{http_code}' -X "$m" -H 'X-Api-Key: errada' -H 'Content-Type: application/json' -d '{}' "$API$p")
  check "$m $p sem chave → 401" test "$r1" = '{"error":"unauthorized"} 401'
  check "$m $p chave errada → 401" test "$r2" = '{"error":"unauthorized"} 401'
done
r=$(curl -s -w ' %{http_code}' -X POST "$API/api/partner/events/$E1/purchases" -H "X-Api-Key: $KEY" -H 'Content-Type: application/json' -d '{"buyerEmail":"a@example.com","cardNumber":"123"}')
check "cartão 123 → 422 invalid_request" test "$r" = '{"error":"invalid_request"} 422'
r=$(curl -s -w ' %{http_code}' -H "X-Api-Key: $KEY" "$API/api/partner/tickets/tkt_naoexiste")
check "ticket inexistente → 404 ticket_not_found" test "$r" = '{"error":"ticket_not_found"} 404'

echo
echo "RESULTADO: $PASS ok, $FAIL falhas"
[[ $FAIL -eq 0 ]]
