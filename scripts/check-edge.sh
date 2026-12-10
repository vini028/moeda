#!/usr/bin/env bash
#
# Verifica a camada de borda do Nginx contra um ambiente já em execução.
#
# Uso:
#   BASE_URL=http://localhost:8080 \
#   ADMIN_TOKEN="<jwt-admin>" \
#   CLIENT_TOKEN="<jwt-client>" \
#   bash scripts/check-edge.sh
#
# Sai com código != 0 se qualquer verificação divergir do esperado.

set -euo pipefail

: "${BASE_URL:?defina BASE_URL (ex.: http://localhost:8080)}"
: "${ADMIN_TOKEN:?defina ADMIN_TOKEN (JWT de um admin)}"
: "${CLIENT_TOKEN:?defina CLIENT_TOKEN (JWT de um client)}"

BASE_URL="${BASE_URL%/}"

pass=0
fail=0
rows=()

request_status() {
  local method="$1"
  local path="$2"
  local token="${3:-}"
  local args=(-s -o /dev/null -w '%{http_code}' -X "$method" --path-as-is)

  if [[ -n "$token" ]]; then
    args+=(-H "Authorization: Bearer ${token}")
  fi

  curl "${args[@]}" "${BASE_URL}${path}"
}

record() {
  local name="$1"
  local expected="$2"
  local actual="$3"

  if [[ "$actual" == "$expected" ]]; then
    pass=$((pass + 1))
    rows+=("OK|${name}|${expected}|${actual}")
  else
    fail=$((fail + 1))
    rows+=("FALHA|${name}|${expected}|${actual}")
  fi
}

record_in() {
  local name="$1"
  local expected_list="$2"
  local actual="$3"

  if [[ " ${expected_list} " == *" ${actual} "* ]]; then
    pass=$((pass + 1))
    rows+=("OK|${name}|${expected_list}|${actual}")
  else
    fail=$((fail + 1))
    rows+=("FALHA|${name}|${expected_list}|${actual}")
  fi
}

expect() {
  local name="$1"
  local expected="$2"
  local method="$3"
  local path="$4"
  local token="${5:-}"
  record "$name" "$expected" "$(request_status "$method" "$path" "$token")"
}

expect_in() {
  local name="$1"
  local expected_list="$2"
  local method="$3"
  local path="$4"
  local token="${5:-}"
  record_in "$name" "$expected_list" "$(request_status "$method" "$path" "$token")"
}

# --- autenticação / autorização básica -------------------------------------
expect "admin sem token é 401"             "401" "GET"   "/users"
expect "client em rota admin é 403"        "403" "GET"   "/users"            "$CLIENT_TOKEN"
expect_in "admin acessa rota admin"        "200" "GET"   "/users"            "$ADMIN_TOKEN"

# --- novas rotas administrativas da Fase 7 ---------------------------------
expect "settlements sem token é 401"       "401" "GET"   "/settlements"
expect "client em settlements é 403"       "403" "GET"   "/settlements"      "$CLIENT_TOKEN"
expect_in "admin acessa settlements"       "200" "GET"   "/settlements"      "$ADMIN_TOKEN"
expect "queues/stats sem token é 401"      "401" "GET"   "/queues/stats"
expect "client em queues/stats é 403"      "403" "GET"   "/queues/stats"     "$CLIENT_TOKEN"
expect_in "admin acessa queues/stats"      "200" "GET"   "/queues/stats"     "$ADMIN_TOKEN"
expect "reconciliation sem token é 401"    "401" "GET"   "/reconciliation/runs"
expect "client em reconciliation é 403"    "403" "GET"   "/reconciliation/runs" "$CLIENT_TOKEN"
expect_in "admin acessa reconciliation"    "200" "GET"   "/reconciliation/runs" "$ADMIN_TOKEN"
expect "webhooks sem token é 401"          "401" "GET"   "/webhooks/endpoints"
expect "client em webhooks é 403"          "403" "GET"   "/webhooks/endpoints" "$CLIENT_TOKEN"
expect_in "admin acessa webhooks"          "200" "GET"   "/webhooks/endpoints" "$ADMIN_TOKEN"

# --- variações de caminho não podem contornar o gate ------------------------
expect "barra dupla //users sem token"     "401" "GET"   "//users"
expect "barra final /users/ sem token"     "401" "GET"   "/users/"
expect "caixa alta /USERS sem token"       "401" "GET"   "/USERS"
expect "%75sers sem token"                 "401" "GET"   "/%75sers"
expect "caixa mista /UsErS sem token"      "401" "GET"   "/UsErS"

# --- prefixo interno não é exposto -----------------------------------------
expect "/internal/auth/admin externo é 404" "404" "GET"  "/internal/auth/admin"

# --- rota de papéis mistos não é bloqueada na borda ------------------------
# Um UUID inexistente deve chegar ao NestJS e falhar lá (400/404/422), nunca
# ser barrado pelo Nginx com 401/403.
expect_in "PATCH /users/:id chega ao app" \
  "400 404 422" \
  "PATCH" "/users/123e4567-e89b-12d3-a456-426614174000" "$CLIENT_TOKEN"

# --- relatório --------------------------------------------------------------
printf '\n%-6s %-42s %-14s %s\n' "STATUS" "VERIFICAÇÃO" "ESPERADO" "OBTIDO"
printf '%-6s %-42s %-14s %s\n' "------" "------------------------------------------" "--------------" "------"
for row in "${rows[@]}"; do
  IFS='|' read -r status name expected actual <<< "$row"
  printf '%-6s %-42s %-14s %s\n' "$status" "$name" "$expected" "$actual"
done

printf '\n%d verificação(ões) OK, %d FALHA(S).\n' "$pass" "$fail"

if [[ "$fail" -ne 0 ]]; then
  exit 1
fi
