# API reference

Base path: the API root (behind the reverse proxy, the console calls it under `/api`). Bodies are JSON. Errors have the shape `{"error": "<code>"}`. Every response carries `X-Request-Id`.

State-changing requests (`POST`, `DELETE`) from another origin are rejected with `403 {"error":"cross_origin_request"}`. Routes marked **session** need the `__Host-session` cookie; without it they answer `401 {"error":"unauthenticated"}`.

## Health

| Route               | Answer                                                                            |
| ------------------- | --------------------------------------------------------------------------------- |
| `GET /health`       | `200 {"status":"ok"}` while the process runs                                      |
| `GET /health/ready` | `200` when PostgreSQL and Valkey answer, `503 {"status":"unavailable"}` otherwise |

## Account

| Route                            | Body                                   | Success                                                                               | Errors                                                                                                                |
| -------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/sign-up`             | `{email, password}`                    | `202 {"status":"accepted"}` (also for an existing email)                              | `400 invalid_request`, `password_too_short`, `password_too_long`, `password_breached`; `503 breach_check_unavailable` |
| `POST /auth/sign-in`             | `{email, password}`                    | `204` + session and device cookies, or `202 {"status":"mfa_required"}` + `__Host-mfa` | `401 invalid_credentials`; `429 too_many_attempts` + `Retry-After`; `503 rate_limit_unavailable`                      |
| `POST /auth/mfa/verify`          | `{code}` (6 digits or a recovery code) | `204` + session and device cookies                                                    | `401 mfa_challenge_expired`, `invalid_mfa_code`; `429 too_many_attempts`                                              |
| `POST /auth/sign-out`            | —                                      | `204`, cookie cleared                                                                 | —                                                                                                                     |
| `GET /auth/session` **session**  | —                                      | `200 {userId}`                                                                        | `401`                                                                                                                 |
| `GET /auth/me` **session**       | —                                      | `200 {id, email, role, totp, passkeys}`                                               | `401`                                                                                                                 |
| `GET /auth/activity` **session** | —                                      | `200 {events: [...]}` (last 50, with risk score, decision and reasons)                | `401`                                                                                                                 |

## Sessions

| Route                                   | Success                                                                        | Errors                  |
| --------------------------------------- | ------------------------------------------------------------------------------ | ----------------------- |
| `GET /auth/sessions` **session**        | `200 {sessions: [{id, createdAt, lastSeenAt, ipAddress, userAgent, current}]}` | `401`                   |
| `DELETE /auth/sessions/:id` **session** | `204` (cookie cleared if it was the current one)                               | `404 session_not_found` |
| `DELETE /auth/sessions` **session**     | `204`, every other session ends                                                | `401`                   |

## Two-step verification

| Route                                       | Body               | Success                                                     | Errors                                                      |
| ------------------------------------------- | ------------------ | ----------------------------------------------------------- | ----------------------------------------------------------- |
| `GET /auth/mfa` **session**                 | —                  | `200 {totp, recoveryCodesRemaining}`                        | `401`                                                       |
| `POST /auth/mfa/totp/setup` **session**     | `{password}`       | `200 {secret, otpauthUri}`, `no-store`                      | `401 invalid_credentials`; `409 mfa_already_enabled`; `429` |
| `POST /auth/mfa/totp/confirm` **session**   | `{code}`           | `200 {recoveryCodes: [10]}`, `no-store`; other sessions end | `400 mfa_setup_required`, `invalid_mfa_code`; `429`         |
| `POST /auth/mfa/recovery-codes` **session** | `{password, code}` | `200 {recoveryCodes: [10]}`, `no-store`                     | `401`; `400 invalid_mfa_code`; `429`                        |
| `POST /auth/mfa/totp/disable` **session**   | `{password, code}` | `204`; other sessions end                                   | `401`; `400 invalid_mfa_code`; `429`                        |

## Passkeys

| Route                                                  | Body               | Success                                               | Errors                                          |
| ------------------------------------------------------ | ------------------ | ----------------------------------------------------- | ----------------------------------------------- |
| `GET /auth/passkeys` **session**                       | —                  | `200 {passkeys: [{id, name, createdAt, lastUsedAt}]}` | `401`                                           |
| `POST /auth/passkeys/registration/options` **session** | `{password}`       | `200` WebAuthn creation options                       | `401`; `429`                                    |
| `POST /auth/passkeys/registration/verify` **session**  | `{name, response}` | `201 {"status":"registered"}`; other sessions end     | `400 passkey_verification_failed`               |
| `DELETE /auth/passkeys/:id` **session**                | `{password}`       | `204`; other sessions end                             | `401`; `404 passkey_not_found`                  |
| `POST /auth/passkeys/sign-in/options`                  | —                  | `200` WebAuthn request options + `__Host-webauthn`    | `429`; `503`                                    |
| `POST /auth/passkeys/sign-in/verify`                   | `{response}`       | `204` + session and device cookies                    | `401 passkey_verification_failed`; `429`; `503` |

## Admin

Every route needs a session of a user with the `ADMIN` role **and** a second factor (TOTP or passkey). Otherwise: `403 forbidden` or `403 admin_mfa_required`. Answers are `no-store`.

| Route                                        | Success                                                                                                | Errors                                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `GET /admin/incidents?status=open\|resolved` | `200 {incidents: [{id, kind, severity, status, userEmail, eventCount, firstSeen, lastSeen, summary}]}` | —                                                                                  |
| `GET /admin/incidents/:id`                   | `200` incident plus `events` (up to 50)                                                                | `404 incident_not_found`                                                           |
| `POST /admin/incidents/:id/summary`          | `200 {summary, likelyCause, recommendedActions}`                                                       | `429` (10 per admin per 10 min); `502 analysis_invalid`; `503 analyst_unavailable` |
| `POST /admin/incidents/:id/resolve`          | `204`                                                                                                  | `404`                                                                              |
| `GET /admin/events?limit=1..200`             | `200 {events: [...]}` across all accounts                                                              | —                                                                                  |

## Metrics

`GET /metrics` exists only when `METRICS_TOKEN` is set and answers `200` in the Prometheus text format with `Authorization: Bearer <token>`, `401` otherwise. Counters: `sentinel_sign_in_attempts_total{outcome}`, `sentinel_risk_decisions_total{decision}`.
