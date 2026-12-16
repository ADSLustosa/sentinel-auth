#!/usr/bin/env bash
# Sobe o build real da API (dist/), confere GET /health e o desligamento gracioso.
set -euo pipefail

port="${SMOKE_PORT:-3999}"
entry="apps/api/dist/main.js"

if [[ ! -f "$entry" ]]; then
  echo "smoke: $entry nao existe; rode: npm run build --workspace apps/api" >&2
  exit 1
fi

# A URL aponta para a porta 1, onde não há banco: a API sobe sem conectar.
DATABASE_URL="postgresql://smoke:smoke@127.0.0.1:1/smoke" HOST=127.0.0.1 PORT="$port" NODE_ENV=production node "$entry" &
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
