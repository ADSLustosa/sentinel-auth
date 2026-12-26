# Operations

## Configuration

All settings come from environment variables, validated at startup. A wrong or missing value stops the process with a message that names the variable and never prints its value.

| Variable              | Required | Default                          | Notes                                                |
| --------------------- | -------- | -------------------------------- | ---------------------------------------------------- |
| `DATABASE_URL`        | yes      | —                                | `postgresql://` URL                                  |
| `VALKEY_URL`          | yes      | —                                | `redis://` or `rediss://` (TLS) URL                  |
| `APP_ORIGIN`          | yes      | —                                | Origin of the console; `https` outside loopback      |
| `MFA_ENCRYPTION_KEY`  | yes      | —                                | 32 bytes in base64 (`openssl rand -base64 32`)       |
| `HOST`, `PORT`        | no       | `127.0.0.1`, `3000`              | Listen address                                       |
| `NODE_ENV`            | no       | `development`                    | `development`, `test` or `production`                |
| `PWNED_PASSWORDS_URL` | no       | `https://api.pwnedpasswords.com` | A mirror can be used                                 |
| `MFA_ISSUER`          | no       | `sentinel-auth`                  | Name shown in authenticator apps and passkey prompts |
| `WEBAUTHN_RP_ID`      | no       | host of `APP_ORIGIN`             | Passkey domain; may be the registrable parent domain |
| `ANOMALY_MODEL`       | no       | `on`                             | `off` keeps the rules only                           |
| `ANTHROPIC_API_KEY`   | no       | —                                | Turns the incident analyst on                        |
| `ANTHROPIC_MODEL`     | no       | `claude-haiku-5-5`               | Model used by the analyst                            |
| `ANTHROPIC_BASE_URL`  | no       | `https://api.anthropic.com`      | Endpoint of the Messages API                         |
| `TRUST_PROXY`         | no       | —                                | Comma-separated IPs or CIDRs of the reverse proxies  |
| `METRICS_TOKEN`       | no       | —                                | At least 32 characters; enables `/metrics`           |

## Deployment

1. Put the API and the console behind one reverse proxy on one origin (for example `https://auth.example.com`), with TLS. Serve the console's `dist/` as static files and forward `/api/*` to the API with the prefix removed.
2. Set `APP_ORIGIN` to that origin and `TRUST_PROXY` to the proxy's address. Without `TRUST_PROXY`, every client would share the proxy's IP and the limits would apply to everyone at once.
3. Send these headers from the proxy for the console:

   ```
   Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'
   Strict-Transport-Security: max-age=63072000; includeSubDomains
   Referrer-Policy: no-referrer
   X-Content-Type-Options: nosniff
   ```

4. Run `npm run db:migrate --workspace apps/api` before starting a new version.
5. Run PostgreSQL and Valkey with authentication and, outside a private network, TLS (`rediss://`, `sslmode=require`).

## Keys and secrets

| Secret               | Where it lives                        | If it leaks                                                                                        |
| -------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `MFA_ENCRYPTION_KEY` | Secret manager, never in the database | Together with a database copy, TOTP secrets can be read: rotate and ask users to set up TOTP again |
| Database password    | Secret manager                        | Rotate; Argon2id and digests limit the damage                                                      |
| `ANTHROPIC_API_KEY`  | Secret manager                        | Revoke in the Anthropic console                                                                    |
| `METRICS_TOKEN`      | Secret manager and the scraper        | Rotate; the endpoint exposes counters only                                                         |

Losing `MFA_ENCRYPTION_KEY` makes every TOTP secret unreadable: users sign in with a recovery code or a passkey and set up TOTP again.

## Administrators

```bash
npm run admin:grant --workspace apps/api -- ops@example.com
```

The command only promotes an existing account. The console opens once the account has TOTP or a passkey.

## Monitoring

- `GET /health` for liveness and `GET /health/ready` for readiness (PostgreSQL and Valkey).
- `GET /metrics` with the bearer token for Prometheus.
- Logs never include passwords, tokens, emails in rate limit alerts, or driver error details. A `warn` line marks defense mode, an unavailable rate limiter or breach check, and an anomaly model that failed to load.

## Tests

| Suite                   | Command                                                   | Needs                                                     |
| ----------------------- | --------------------------------------------------------- | --------------------------------------------------------- |
| Unit and integration    | `npm test`                                                | Docker (Testcontainers starts PostgreSQL 18 and Valkey 9) |
| Smoke test of the build | `npm run build --workspace apps/api && npm run smoke:api` | Nothing else                                              |
| End-to-end              | `npm run e2e --workspace apps/web`                        | Built API, migrated database, Valkey, Chromium            |

For the end-to-end suite locally:

```bash
docker compose up -d --wait
npm run build --workspace apps/api
(set -a; . ./.env; set +a; npm run db:migrate --workspace apps/api)
npx --no-install playwright install chromium   # once, inside apps/web
(set -a; . ./.env; set +a; npm run e2e --workspace apps/web)
```

Playwright starts a local fake of Pwned Passwords, the compiled API and the Vite dev server by itself.

## Retraining the anomaly model

```bash
cd ml
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python train.py
```

The script writes `apps/api/models/anomaly-v1.onnx`, its contract (`anomaly-v1.json`, with the SHA-256 and reference vectors) and `ml/REPORT.md`. The same seed and versions produce the same bytes. A change to the features needs a new model version.
