<div align="center">

<img src="assets/banner.svg" alt="sentinel-auth: adaptive authentication. Every sign-in gets a risk score and is allowed, challenged or blocked in real time." width="100%">

<br>

[![License](https://img.shields.io/github/license/ADSLustosa/sentinel-auth?style=for-the-badge)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D26%20%3C27-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7%20native-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Signed commits](https://img.shields.io/badge/commits-signed-6f42c1?style=for-the-badge&logo=git&logoColor=white)
[![CI](https://img.shields.io/github/actions/workflow/status/ADSLustosa/sentinel-auth/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI)](https://github.com/ADSLustosa/sentinel-auth/actions/workflows/ci.yml)
![Status](https://img.shields.io/badge/status-in%20development-d29922?style=for-the-badge)

**English** · [Português](README.pt-BR.md)

[In plain language](#-in-plain-language) ·
[What exists today](#-what-exists-today) ·
[Architecture](#-architecture) ·
[Roadmap](#-roadmap) ·
[Getting started](#-getting-started)

</div>

> [!NOTE]
> **Built in public, one reviewed stage at a time.** This README only states what already exists in the code. Everything else is marked as _planned_ and becomes ✅ when the pull request that proves it is merged. The banner and the diagram show the target behavior.

---

## 💡 In plain language

> For recruiters, managers and anyone without a technical background. The technical part starts at [What exists today](#-what-exists-today).

### What is it?

When you log in to a website, most systems check one thing: **is the password right?** sentinel-auth also asks a second question: **does this attempt look like you?**

![How sentinel-auth judges every sign-in: the request goes through context checks and a risk engine made of rules and an ML model, then it is allowed, challenged with a second factor or blocked. An LLM analyst summarizes incidents off the login path.](assets/how-it-works.svg)

<sub>Target behavior, built in stages 8 to 10 of the [roadmap](#-roadmap).</sub>

### An analogy

Think of the login screen as the **entrance of a bank branch**:

| At the bank entrance                                                | In sentinel-auth                                   |
| ------------------------------------------------------------------- | -------------------------------------------------- |
| A regular customer, at the usual time, walks straight in            | Known device and usual pattern: **access granted** |
| Someone with the right card but acting strangely is asked for an ID | Unusual attempt: **second factor required**        |
| A person trying hundreds of cards in a row is stopped               | Credential stuffing: **blocked**                   |
| The security team gets a short report of what happened              | **AI summary** of the incident for administrators  |

### Why does it matter?

Most account takeovers do not break passwords: they **reuse passwords leaked from other sites**. Checking only the password cannot tell the owner apart from someone holding a stolen copy. Looking at the context of each attempt can.

---

## 🧭 What exists today

**Stage 5: sign-in and sessions.** `POST /auth/sign-in` checks the password without revealing which emails exist, records every attempt and opens a server-side session in Valkey, handed to the browser as a `__Host-` cookie. `GET /auth/session` reads it and `POST /auth/sign-out` ends it on the server. `GET /auth/sessions` lists every active session (device, IP, last use), and `DELETE /auth/sessions/:id` or `DELETE /auth/sessions` ends one of them or all the others.

**Stage 6: rate limiting.** Sign-in attempts are limited per IP and per account, and more strictly per IP while failures spike across the service, with counters in Valkey shared by every API instance. A blocked attempt gets `429` with `Retry-After` and is recorded in `login_events`. When Valkey is down, sign-in answers `503` instead of skipping the limit.

| Area                 | What is in place                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo             | npm workspaces (`apps/*`, `packages/*`, `tools/*`) with a single lockfile                                                                                                                                                                                                                                                                                 |
| TypeScript           | Strict base config shared by every workspace; TypeScript 7 (native compiler)                                                                                                                                                                                                                                                                              |
| `apps/api`           | NestJS 12 on Fastify (native ESM): `GET /health` (liveness) and `GET /health/ready` (readiness: 503 when the database or Valkey does not answer, without leaking details), configuration validated with Zod at startup (`DATABASE_URL`, `VALKEY_URL` and `APP_ORIGIN` required, URLs never echoed), security headers on every response, graceful shutdown |
| Sign-in and sessions | `POST /auth/sign-in`, `GET /auth/session`, `POST /auth/sign-out`, `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `DELETE /auth/sessions`; details in [Session security](#-session-security)                                                                                                                                                           |
| Rate limiting        | Per IP, per account and on failure spikes; details in [Rate limiting](#-rate-limiting)                                                                                                                                                                                                                                                                    |
| Sign-up              | `POST /auth/sign-up`; details in [Sign-up security](#-sign-up-security)                                                                                                                                                                                                                                                                                   |
| `packages/shared`    | Isomorphic package: the compiler **rejects** any Node.js-only or browser-only API in it                                                                                                                                                                                                                                                                   |
| Local infrastructure | Docker Compose with PostgreSQL 18 and Valkey 9: images pinned by digest, ports on `127.0.0.1` only, health checks, both passwords mounted as Compose secrets (out of the process list and `docker inspect`)                                                                                                                                               |
| Database             | Prisma ORM 7 (no Rust query engine) with `users`, `password_credentials` and `login_events`; UUIDv7 keys generated by PostgreSQL 18; `CHECK` constraints that reject non-normalized emails and anything but Argon2id hashes; versioned, reviewed SQL migrations                                                                                           |
| Code quality         | Biome as linter and formatter                                                                                                                                                                                                                                                                                                                             |
| Tests                | Vitest, written test-first; integration tests against a disposable PostgreSQL 18 and Valkey 9 started by Testcontainers, the database migrated as in production; a local fake of the Pwned Passwords API, so no test reaches the internet; a smoke test that boots the compiled build                                                                     |
| Local guardrails     | pre-commit hooks: gitleaks secret scanning, private key detection, JSON/YAML validation, Biome                                                                                                                                                                                                                                                            |
| CI                   | GitHub Actions: `Typecheck and lint` (plus `npm audit --omit=dev`), `Secret scan` (full history) and `Tests` (tests, build, smoke test, generated-visuals check)                                                                                                                                                                                          |
| Visual identity      | `tools/brand`: animated banner and diagram generated from design tokens, in English and Portuguese, with reduced-motion support                                                                                                                                                                                                                           |

### 🍪 Session security

| Decision                                                                                              | Why                                                                                                    |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Opaque random token (32 bytes); Valkey stores only its SHA-256                                        | Nothing in the token can be decoded or forged, and a copy of Valkey's data yields no usable session    |
| `__Host-` cookie with `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/` and no `Domain`               | Bound to this exact origin, out of reach of scripts and not sent on requests from other sites          |
| 30 minutes idle, 8 hours at most, enforced by the server                                              | A forgotten or stolen session expires on its own; the cookie carries no lifetime of its own            |
| Sign-out deletes the session on the server                                                            | A copied token stops working at once, not just the browser's cookie                                    |
| A session cookie sent twice is rejected                                                               | Blocks cookie tossing, where a planted cookie pins the victim to the attacker's session                |
| `403` for state-changing requests from another origin (`Origin`, then `Sec-Fetch-Site`)               | A second CSRF barrier besides `SameSite`, applied to every route by default, sign-out included         |
| Same `401` and the same Argon2id work for an unknown email                                            | Sign-in does not reveal, by answer or by timing, which emails have an account                          |
| Each session has a random public ID, unrelated to its token                                           | The list can be shown and acted on without exposing anything that opens a session                      |
| At most 10 sessions per user; a sign-in beyond that ends the oldest                                   | Someone holding the password cannot pile up sessions                                                   |
| An ID that is not the user's gets the same `404` as an unknown one                                    | The API does not reveal which session IDs exist                                                        |
| IP and User-Agent are kept only while the session lives (8 hours at most)                             | Personal data with a clear purpose, account security, and the shortest retention that serves it (LGPD) |
| Every attempt recorded in `login_events` (IP, User-Agent, outcome: succeeded, failed or rate limited) | The input for the risk engine (Stage 8)                                                                |

### 🚦 Rate limiting

| Decision                                                                                                                           | Why                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sliding window counters in Valkey, checked and updated by one Lua script                                                           | Atomic across every API instance, with no burst at the edge of a fixed window                                                                           |
| 20 sign-in attempts per minute per IP                                                                                              | Slows down guessing from one address                                                                                                                    |
| 5 failures per 15 minutes per account, keyed by the SHA-256 of the email                                                           | Slows down guessing one account from many addresses; Valkey holds no list of emails, and an unknown email counts the same, so the limit reveals nothing |
| More than 100 failures per minute across the service turns on defense mode: 5 attempts per IP per minute, and a warning in the log | Many accounts failing at once is the signature of credential stuffing                                                                                   |
| Temporary `429` with `Retry-After`, never a permanent lockout                                                                      | A lockout would let anyone lock any account by failing on purpose                                                                                       |
| Limits checked before the password; a blocked attempt is recorded as `RATE_LIMITED`                                                | A blocked attempt costs no Argon2id work and no account lookup, and the risk engine still sees it                                                       |
| Fail closed: `503` when Valkey does not answer                                                                                     | Taking Valkey down must not open the way to unlimited guesses                                                                                           |
| The window time comes from the API clock                                                                                           | The limiter is tested with a fake clock; in production, instances keep their clocks in sync (NTP)                                                       |
| Known limit: the IP is the API's direct peer                                                                                       | Behind a proxy every client would share one IP; trusted proxy settings come in Stage 12                                                                 |

### 🔑 Sign-up security

| Decision                                                        | Why                                                                                                                                                                            |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 15 to 128 characters, counted as Unicode code points after NFKC | NIST SP 800-63B-4 requires 15 when the password is the only factor; the cap bounds the hashing cost; normalization makes the same text typed on any keyboard the same password |
| Breached password check with k-anonymity (Pwned Passwords)      | Only the first 5 characters of a SHA-1 leave the server, and `Add-Padding` hides the size of the answer                                                                        |
| Fail closed: `503` when the breach check cannot run             | No account is created without the check; a captive portal page can never read as "not breached"                                                                                |
| Argon2id from `node:crypto`, OWASP cost (19 MiB, t=2, p=1)      | Memory-hard hashing with no dependency, checked against the RFC 9106 test vector; the cost lives in each PHC hash, so it can be raised later                                   |
| Same `202` and the same work for an existing email              | Sign-up does not reveal, by answer or by timing, which emails have an account                                                                                                  |
| Constant-time hash comparison                                   | Response time does not leak how many bytes of a hash matched                                                                                                                   |

### 🔐 Supply-chain hardening

| Decision                                                  | Why                                                                                                              |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Actions pinned by commit SHA                              | A tag can be moved to malicious code; a commit cannot                                                            |
| Container images pinned by tag and digest                 | A tag can be republished with different content; a digest names one exact image                                  |
| Scoped `overrides` for vulnerable transitive dependencies | A fix reaches only the package that needs it, without upgrading the whole tree                                   |
| `npm audit --omit=dev` in CI                              | A vulnerable production dependency fails the build; dev-only advisories are reviewed and documented case by case |
| `permissions: {}` and read-only tokens per job            | A compromised action gets a token that cannot write to the repository                                            |
| `ignore-scripts=true`                                     | Dependencies cannot run install scripts, a common malware entry point                                            |
| `save-exact=true` and `npm ci`                            | The code that runs is exactly the code in `package-lock.json`                                                    |
| Dependabot with a 7-day cooldown                          | New releases wait a week, the window in which compromised packages are usually caught                            |
| No dependency cache in CI                                 | Removes a cache poisoning path between pull requests and `main`                                                  |
| Signed commits and a protected `main`                     | Every change arrives through a reviewed pull request with verified authorship                                    |

---

## 🧱 Architecture

> [!IMPORTANT]
> **Partly planned.** The diagram marks what is built so far: the API, PostgreSQL and Valkey. Every other part shows the roadmap stage that delivers it.

![Architecture of sentinel-auth: a React admin console calls the NestJS API, which stores accounts and login events in PostgreSQL, sessions and rate limits in Valkey, and asks a risk engine (rules plus an ML model) for a score. An LLM analyst summarizes incidents off the login path. The API, PostgreSQL and Valkey are built; each other part shows the roadmap stage that delivers it.](assets/architecture.svg)

Threat detection works in three layers:

| Layer                | What it does                                                                                         | Why it is built this way                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Rules                | Deterministic signals: new device, impossible travel, failure velocity, credential stuffing patterns | Fast, explainable and testable                                                                                           |
| ML anomaly model     | Isolation Forest trained on synthetic data, exported to ONNX and run inside Node.js                  | Catches patterns the rules did not anticipate                                                                            |
| LLM incident analyst | Summarizes incidents for administrators                                                              | Kept **off** the login path: latency, cost, and prompt injection through attacker-controlled fields such as `User-Agent` |

---

## 📍 Roadmap

| Stage | Scope                                                                                       | Status                                                                                                                      |
| ----- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 1     | Monorepo setup and repository hygiene                                                       | ✅ ([#2](https://github.com/ADSLustosa/sentinel-auth/pull/2), [#3](https://github.com/ADSLustosa/sentinel-auth/pull/3))     |
| 2     | Docker Compose (PostgreSQL, Valkey), NestJS skeleton, health check, validated configuration | ✅ ([#8](https://github.com/ADSLustosa/sentinel-auth/pull/8))                                                               |
| 3     | Database schema with Prisma                                                                 | ✅ ([#12](https://github.com/ADSLustosa/sentinel-auth/pull/12))                                                             |
| 4     | Sign-up with Argon2id and breached password check (k-anonymity)                             | ✅ ([#19](https://github.com/ADSLustosa/sentinel-auth/pull/19))                                                             |
| 5     | Sign-in, Valkey sessions, `__Host-` cookies, session listing and revocation                 | ✅ ([#21](https://github.com/ADSLustosa/sentinel-auth/pull/21), [#24](https://github.com/ADSLustosa/sentinel-auth/pull/24)) |
| 6     | Distributed rate limiting and credential stuffing defense                                   | ✅ ([#26](https://github.com/ADSLustosa/sentinel-auth/pull/26))                                                             |
| 7     | MFA: TOTP with recovery codes, then passkeys (WebAuthn)                                     | Planned                                                                                                                     |
| 8     | Risk engine v1: rules, risk score and step-up authentication                                | Planned                                                                                                                     |
| 9     | Risk engine v2: ML anomaly model (ONNX) with evaluation metrics                             | Planned                                                                                                                     |
| 10    | LLM incident analyst with prompt injection defenses                                         | Planned                                                                                                                     |
| 11    | React security console                                                                      | Planned                                                                                                                     |
| 12    | End-to-end tests, observability, changelog and `v1.0.0` release                             | Planned                                                                                                                     |

---

## 🚀 Getting started

**Requirements:** Node.js 26 (npm 11 or later), [pre-commit](https://pre-commit.com/) and Docker with Compose. Docker must be running for `npm test`: the integration tests start their own PostgreSQL and Valkey.

```bash
git clone https://github.com/ADSLustosa/sentinel-auth.git
cd sentinel-auth
nvm use            # Node 26, read from .nvmrc
npm ci             # exact versions from package-lock.json
pre-commit install # secret scanning and checks before every commit
```

**Run the API locally:**

```bash
cp .env.example .env && chmod 600 .env   # local secrets, ignored by Git
# random passwords, each one written to its variable and to its URL
pg_password="$(openssl rand -hex 24)"
valkey_password="$(openssl rand -hex 24)"
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=${pg_password}/" .env
sed -i "/^DATABASE_URL=/s/:change-me@/:${pg_password}@/" .env
sed -i "s/^VALKEY_PASSWORD=.*/VALKEY_PASSWORD=${valkey_password}/" .env
sed -i "/^VALKEY_URL=/s/:change-me@/:${valkey_password}@/" .env
unset pg_password valkey_password
docker compose up -d --wait              # PostgreSQL and Valkey, on 127.0.0.1 only
npm run db:migrate --workspace apps/api  # applies the database migrations
npm run build --workspace apps/api
npm start --workspace apps/api           # http://127.0.0.1:3000/health/ready
```

Ports 5432 or 6379 already in use? Set `POSTGRES_PORT` and `VALKEY_PORT` in `.env`, and the same ports in `DATABASE_URL` and `VALKEY_URL`. `APP_ORIGIN` is the origin of the web app allowed to send state-changing requests (Vite's dev server by default).

| Command                                   | What it does                                                                                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`                       | Type-checks every workspace                                                                                                        |
| `npm run lint`                            | Lint and formatting check (read-only)                                                                                              |
| `npm run lint:fix`                        | Applies safe lint and formatting fixes                                                                                             |
| `npm test`                                | Runs the tests of every workspace (Docker must be running)                                                                         |
| `npm run smoke:api`                       | Boots the built API and checks health, sign-up, the Origin check, sign-in without Valkey, the session routes and graceful shutdown |
| `npm run db:migrate --workspace apps/api` | Applies the database migrations (`prisma migrate deploy`)                                                                          |
| `npm run brand`                           | Regenerates the README visuals in `assets/`                                                                                        |

---

## 📄 License

[MIT](LICENSE) © ADSLustosa
