#!/usr/bin/env bash
# Sobe o build real da API (dist/), confere GET /health, o cadastro, a
# checagem de Origin, o login sem Valkey, o segundo fator, as rotas de sessão
# (inclusive listar e revogar) e o desligamento gracioso.
set -euo pipefail

port="${SMOKE_PORT:-3999}"
entry="apps/api/dist/main.js"

if [[ ! -f "$entry" ]]; then
  echo "smoke: $entry nao existe; rode: npm run build --workspace apps/api" >&2
  exit 1
fi

# As URLs apontam para a porta 1, onde nada escuta: a API sobe sem banco e
# sem consultar a internet. A chave do MFA é de teste (32 bytes iguais).
MFA_ENCRYPTION_KEY="BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=" PWNED_PASSWORDS_URL="http://127.0.0.1:1" VALKEY_URL="redis://127.0.0.1:1" APP_ORIGIN="http://localhost:5173" DATABASE_URL="postgresql://smoke:smoke@127.0.0.1:1/smoke" HOST=127.0.0.1 PORT="$port" NODE_ENV=production node "$entry" &
pid=$!
trap 'kill -KILL "$pid" 2>/dev/null || true' EXIT

body=""
for _ in $(seq 1 50); do
  if body="$(curl -fsS "http://127.0.0.1:${port}/health" 2>/dev/null)"; then
    break
  fi
  sleep 0.2
done

if [[ "$body" != '{"status":"ok"}' ]]; then
  echo "smoke: /health respondeu '${body:-nada}'" >&2
  exit 1
fi
echo "smoke: GET /health OK"

# Sem banco, a prontidão precisa ser 503. A rota só responde se o Nest
# conseguiu injetar o PrismaService no controller: prova os metadados do build.
ready="$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:${port}/health/ready")"
if [[ "$ready" != "503" ]]; then
  echo "smoke: /health/ready respondeu ${ready}; esperado 503 sem banco" >&2
  exit 1
fi
echo "smoke: GET /health/ready 503 sem banco OK"

# Argumentos depois do corpo vão direto para o curl (ex.: -H 'origin: ...').
signup() {
  local body="$1"
  shift
  curl -sS -H 'content-type: application/json' "$@" -d "$body" \
    -w ' %{http_code}' "http://127.0.0.1:${port}/auth/sign-up"
}

# Senha curta: 400 sem rede nem banco. A resposta só existe se o Nest
# injetou o SignUpService no AuthController (metadados do build).
short="$(signup '{"email":"smoke@example.com","password":"short"}')"
if [[ "$short" != '{"error":"password_too_short"} 400' ]]; then
  echo "smoke: cadastro com senha curta respondeu '${short}'" >&2
  exit 1
fi
echo "smoke: POST /auth/sign-up senha curta 400 OK"

# POST de outra origem: 403 antes da rota. Prova que o guard global foi
# registrado e recebeu a APP_ORIGIN no build.
cross="$(signup '{"email":"smoke@example.com","password":"short"}' -H 'origin: https://evil.example')"
if [[ "$cross" != '{"error":"cross_origin_request"} 403' ]]; then
  echo "smoke: POST de outra origem respondeu '${cross}'" >&2
  exit 1
fi
echo "smoke: POST de outra origem 403 OK"

# Senha válida com a base de vazamentos inacessível: 503 (fail closed).
# Prova a injeção do BREACH_CHECKER no build.
down="$(signup '{"email":"smoke@example.com","password":"correct horse battery staple 42"}')"
if [[ "$down" != '{"error":"breach_check_unavailable"} 503' ]]; then
  echo "smoke: cadastro sem a base de vazamentos respondeu '${down}'" >&2
  exit 1
fi
echo "smoke: POST /auth/sign-up 503 sem a base de vazamentos OK"

# Sem Valkey, o login é 503: o limite de tentativas nunca é pulado (fail
# closed). Prova a injeção do SlidingWindowLimiter (fábrica) no build.
limited="$(curl -sS -H 'content-type: application/json' \
  -d '{"email":"smoke@example.com","password":"fake_password-fake_password-"}' \
  -w ' %{http_code}' "http://127.0.0.1:${port}/auth/sign-in")"
if [[ "$limited" != '{"error":"rate_limit_unavailable"} 503' ]]; then
  echo "smoke: login sem Valkey respondeu '${limited}'" >&2
  exit 1
fi
echo "smoke: POST /auth/sign-in 503 sem Valkey OK"

# Segundo fator sem o cookie do desafio: 401 sem consultar o Valkey. Prova a
# rota e a fábrica do MfaChallengeStore no build.
mfa="$(curl -sS -H 'content-type: application/json' -d '{"code":"123456"}' \
  -w ' %{http_code}' "http://127.0.0.1:${port}/auth/mfa/verify")"
if [[ "$mfa" != '{"error":"mfa_challenge_expired"} 401' ]]; then
  echo "smoke: POST /auth/mfa/verify sem desafio respondeu '${mfa}'" >&2
  exit 1
fi
echo "smoke: POST /auth/mfa/verify 401 sem desafio OK"

# Rotas de cadastro do MFA exigem sessão: 401 sem cookie.
mfa_status="$(curl -sS -w ' %{http_code}' "http://127.0.0.1:${port}/auth/mfa")"
if [[ "$mfa_status" != '{"error":"unauthenticated"} 401' ]]; then
  echo "smoke: GET /auth/mfa sem cookie respondeu '${mfa_status}'" >&2
  exit 1
fi
echo "smoke: GET /auth/mfa sem cookie 401 OK"

# Login com passkey sem o cookie do desafio: 401 antes de qualquer consulta
# ao banco. O limite por IP consulta o Valkey, que está fora: fail closed (503).
passkey="$(curl -sS -H 'content-type: application/json' \
  -d '{"response":{"id":"AAAA"}}' \
  -w ' %{http_code}' "http://127.0.0.1:${port}/auth/passkeys/sign-in/verify")"
if [[ "$passkey" != '{"error":"rate_limit_unavailable"} 503' ]]; then
  echo "smoke: login com passkey sem Valkey respondeu '${passkey}'" >&2
  exit 1
fi
echo "smoke: POST /auth/passkeys/sign-in/verify 503 sem Valkey OK"

# Painel de segurança sem sessão: 401. Prova o AdminController no build.
admin="$(curl -sS -w ' %{http_code}' "http://127.0.0.1:${port}/admin/incidents")"
if [[ "$admin" != '{"error":"unauthenticated"} 401' ]]; then
  echo "smoke: GET /admin/incidents sem cookie respondeu '${admin}'" >&2
  exit 1
fi
echo "smoke: GET /admin/incidents sem cookie 401 OK"

# Sem cookie, a sessão é 401 sem consultar o Valkey. A rota só responde se o
# Nest injetou o SessionStore (fábrica do AppModule) no build.
session="$(curl -sS -w ' %{http_code}' "http://127.0.0.1:${port}/auth/session")"
if [[ "$session" != '{"error":"unauthenticated"} 401' ]]; then
  echo "smoke: GET /auth/session sem cookie respondeu '${session}'" >&2
  exit 1
fi
echo "smoke: GET /auth/session sem cookie 401 OK"

# Listar e revogar sessões também exigem uma sessão: prova as rotas no build.
for route in "GET /auth/sessions" "DELETE /auth/sessions"; do
  method="${route%% *}"
  path="${route#* }"
  answer="$(curl -sS -X "$method" -w ' %{http_code}' "http://127.0.0.1:${port}${path}")"
  if [[ "$answer" != '{"error":"unauthenticated"} 401' ]]; then
    echo "smoke: ${route} sem cookie respondeu '${answer}'" >&2
    exit 1
  fi
  echo "smoke: ${route} sem cookie 401 OK"
done

# Logout sem sessão: 204 e o cookie apagado, com todos os atributos.
headers="$(curl -sS -o /dev/null -D - -X POST "http://127.0.0.1:${port}/auth/sign-out" | tr -d '\r')"
status_line="$(head -n 1 <<<"$headers")"
cookie="$(grep -i '^set-cookie:' <<<"$headers" || true)"
expected='__Host-session=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0'
if [[ "$status_line" != *" 204"* || "${cookie#*: }" != "$expected" ]]; then
  echo "smoke: POST /auth/sign-out respondeu '${status_line}' / '${cookie}'" >&2
  exit 1
fi
echo "smoke: POST /auth/sign-out 204 com o cookie apagado OK"

kill -TERM "$pid"
for _ in $(seq 1 50); do
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.2
done
if kill -0 "$pid" 2>/dev/null; then
  echo "smoke: o processo ignorou o SIGTERM por 10 s" >&2
  exit 1
fi

status=0
wait "$pid" || status=$?
trap - EXIT
if [[ "$status" -ne 0 && "$status" -ne 143 ]]; then
  echo "smoke: o processo saiu com codigo $status apos o SIGTERM" >&2
  exit 1
fi
echo "smoke: desligamento gracioso OK (codigo $status)"
