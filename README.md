<div align="center">

<img src="assets/banner.svg" alt="sentinel-auth: adaptive authentication. Every sign-in gets a risk score and is allowed, challenged or blocked in real time." width="100%">

<br>

[![License](https://img.shields.io/github/license/ADSLustosa/sentinel-auth?style=for-the-badge)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D26%20%3C27-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7%20native-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Signed commits](https://img.shields.io/badge/commits-signed-6f42c1?style=for-the-badge&logo=git&logoColor=white)
[![CI](https://img.shields.io/github/actions/workflow/status/ADSLustosa/sentinel-auth/ci.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI)](https://github.com/ADSLustosa/sentinel-auth/actions/workflows/ci.yml)
![Release](https://img.shields.io/badge/release-v1.0.0-2ea44f?style=for-the-badge)

**English** · [Português](README.pt-BR.md)

[In plain language](#-in-plain-language) ·
[Features](#-features) ·
[Architecture](#-architecture) ·
[Security](#-security-design) ·
[Getting started](#-getting-started) ·
[Documentation](#-documentation)

</div>

---

## 💡 In plain language

> For recruiters, managers and anyone without a technical background. The technical part starts at [Features](#-features).

### What is it?

When you sign in to a website, most systems check one thing: **is the password right?** sentinel-auth also asks a second question: **does this attempt look like the real owner?**

Passwords leak all the time, and attackers reuse them on other sites. A correct password is no longer proof of identity. sentinel-auth looks at the context of each attempt (the device, the network, the time, recent failures) and gives it a risk score from 0 to 100. Familiar sign-ins go straight through. Unusual ones are asked for a second proof. Attacks are stopped.

![How sentinel-auth judges every sign-in: the request goes through context checks and a risk engine made of rules and an ML model, then it is allowed, challenged with a second factor or blocked. An LLM analyst summarizes incidents off the login path.](assets/how-it-works.svg)

### An analogy

Think of the sign-in screen as the **entrance of a bank branch**:

| At the bank entrance                                                | In sentinel-auth                                   |
| ------------------------------------------------------------------- | -------------------------------------------------- |
| A regular customer, at the usual time, walks straight in            | Known device and usual pattern: **access granted** |
| Someone with the right card but acting strangely is asked for an ID | Unusual attempt: **second factor required**        |
| A person trying hundreds of cards in a row is stopped               | Credential stuffing: **blocked**                   |
| The security team gets a short report of what happened              | **AI summary** of the incident for administrators  |

### What a user can do

- Create an account and sign in with a password checked against known data breaches.
- Turn on **two-step verification** with an authenticator app, and keep one-time recovery codes.
- Sign in with a **passkey** (fingerprint, face or device PIN), which phishing sites cannot use.
- See every device that is signed in, and sign any of them out.
- See their own sign-in history, with how risky each attempt looked and why.

### What the security team can do

- Follow every sign-in across all accounts in a live feed.
- Review **incidents**: blocked sign-ins, unusual attempts and wrong verification codes, grouped per account.
- Ask an **AI analyst** for a short summary of an incident, with the likely cause and suggested actions.

### Why it matters

Most account takeovers do not break passwords: they **reuse passwords leaked from other sites**. Checking only the password cannot tell the owner apart from someone holding a stolen copy. Looking at the context of each attempt can, and phishing-resistant passkeys remove the password from the picture entirely.

---

## ✨ Features

| Area                  | What is in place                                                                                                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-up               | Argon2id password hashing, 15 to 128 characters after NFKC normalization, breached password check with k-anonymity, identical answer for existing emails             |
| Sign-in and sessions  | Opaque server-side sessions in Valkey, `__Host-` cookies, idle and absolute timeouts, device list and remote sign-out, at most 10 sessions per user                  |
| Two-step verification | TOTP (RFC 6238) with an encrypted secret, single-use codes, 10 recovery codes stored as digests, a short-lived challenge between the password and the code           |
| Passkeys              | WebAuthn registration and passwordless sign-in with user verification, discoverable credentials and a signature counter check                                        |
| Rate limiting         | Sliding windows in Valkey per IP, per account and service-wide, with a stricter defense mode during credential stuffing waves; fails closed when Valkey is down      |
| Risk engine, layer 1  | Explainable rules: new device, new network, recent failures, attack wave; a score from 0 to 100 with readable reasons and three decisions (allow, step up, block)    |
| Risk engine, layer 2  | Isolation Forest anomaly model trained on synthetic data, exported to ONNX and run inside the API, verified by SHA-256 at startup                                    |
| Risk engine, layer 3  | LLM incident analyst (Claude API), off the sign-in path, with pseudonymized input, untrusted-data framing and schema-validated output                                |
| Security console      | React application for users (security settings, devices, activity) and administrators (incidents, live feed, AI summaries)                                           |
| Operations            | Health and readiness checks, request IDs, Prometheus metrics behind a token, trusted proxy list, graceful shutdown, `admin:grant` command                            |
| Quality               | Test-first development: unit, integration (real PostgreSQL 18 and Valkey 9 through Testcontainers), smoke test of the compiled build and Playwright end-to-end tests |
| Supply chain          | Pinned actions and images, exact dependency versions, 7-day cooldown, production dependency audit in CI, secret scanning, signed commits, protected `main`           |

---

## 🧱 Architecture

![Architecture of sentinel-auth: a React security console calls the NestJS API, which stores accounts and login events in PostgreSQL, sessions and rate limits in Valkey, and asks a risk engine (rules plus an ML model) for a score. An LLM analyst summarizes incidents off the login path.](assets/architecture.svg)

| Component     | Technology                                                 | Responsibility                                            |
| ------------- | ---------------------------------------------------------- | --------------------------------------------------------- |
| `apps/api`    | NestJS 12 on Fastify, TypeScript 7, Prisma 7, Zod 4        | Authentication, sessions, risk engine, admin API          |
| `apps/web`    | React 19, Vite 8                                           | Security console for users and administrators             |
| `ml/`         | Python, scikit-learn, skl2onnx                             | Training, evaluation and ONNX export of the anomaly model |
| PostgreSQL 18 | UUIDv7 keys, `CHECK` constraints, versioned SQL migrations | Accounts, credentials, sign-in events, devices, incidents |
| Valkey 9      | Lua scripts, `MULTI`, expiring keys                        | Sessions, rate limit counters, short-lived challenges     |
| Claude API    | Messages API, called only when `ANTHROPIC_API_KEY` is set  | Incident summaries for administrators                     |

### How a sign-in is decided

1. **Rate limits** are checked before any password work: per IP, per account and service-wide.
2. The **password** is verified with Argon2id. An unknown email costs the same time as a known one.
3. The **risk engine** scores the attempt: rules first, then the anomaly model when the account has history.
4. The **decision** follows the score: below 30 allow, 30 to 69 step up, 70 or more block. A block answers exactly like a wrong password, so it never confirms that the password was right.
5. Accounts with **two-step verification** always answer the second-factor challenge. Every attempt, with its score, reasons and decision, is recorded in `login_events`.

The full design, with data flows and trust boundaries, is in [docs/architecture.md](docs/architecture.md).

---

## 🔐 Security design

| Threat                                   | Control                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Reused passwords from other breaches     | Breached password check at sign-up (k-anonymity), risk engine, two-step verification, passkeys                           |
| Brute force and credential stuffing      | Per-IP, per-account and global sliding windows; defense mode; generic answers; failures feed the risk engine             |
| Account enumeration                      | Same answer and the same Argon2id work for known and unknown emails, at sign-up and sign-in                              |
| Session theft and fixation               | Opaque tokens stored as SHA-256, `__Host-` cookies with `HttpOnly`, `Secure`, `SameSite=Strict`, new session per sign-in |
| Cross-site request forgery               | `SameSite=Strict` plus an `Origin` and `Sec-Fetch-Site` check on every state-changing route                              |
| Phishing                                 | Passkeys bound to the site's origin; TOTP codes valid once                                                               |
| Stolen session changing account security | Password re-entry (and a second factor) before MFA or passkey changes; other sessions end after every change             |
| Database leak                            | Argon2id hashes, digests for tokens and recovery codes, TOTP secrets sealed with AES-256-GCM under a key kept elsewhere  |
| Prompt injection through request fields  | Analyst off the sign-in path, pseudonymized and sanitized input framed as untrusted data, JSON schema on the answer      |
| Tampered ML model                        | SHA-256 of the ONNX file checked against its contract before loading; rules keep working without the model               |
| Spoofed client IP                        | `X-Forwarded-For` accepted only from the proxies listed in `TRUST_PROXY`                                                 |

Every row is backed by tests. The threat model, the residual risks and the LGPD notes are in [docs/security.md](docs/security.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

---

## 🤖 The anomaly model

The second layer of the risk engine is an **Isolation Forest** trained only on legitimate sign-ins, so it learns what normal looks like and flags what departs from it. Seven features describe each attempt: distance from the habitual hour, new device, new network, recent failures, attack wave, time since the last success and networks used in the last 24 hours.

| Metric (synthetic test set)        | Value  |
| ---------------------------------- | ------ |
| ROC-AUC                            | 0.9976 |
| PR-AUC                             | 0.9912 |
| Precision at score ≥ 0.5           | 0.9712 |
| Recall at score ≥ 0.5              | 0.9440 |
| False positive rate at score ≥ 0.5 | 0.0056 |

The numbers measure the model against simulated scenarios, not real traffic. Training is reproducible (fixed seed, pinned versions, same bytes) and a parity test proves that Node reproduces the scores computed in Python. Details in [ml/REPORT.md](ml/REPORT.md).

---

## 🚀 Getting started

**Requirements:** Node.js 26 (npm 11 or later), Docker with Compose and [pre-commit](https://pre-commit.com/). Docker must be running for `npm test`: the integration tests start their own PostgreSQL and Valkey.

```bash
git clone https://github.com/ADSLustosa/sentinel-auth.git
cd sentinel-auth
nvm use            # Node 26, read from .nvmrc
npm ci             # exact versions from package-lock.json
pre-commit install # secret scanning and checks before every commit
```

**Run the API and the console locally:**

```bash
cp .env.example .env && chmod 600 .env   # local secrets, ignored by Git
# random passwords and key, each one written where it is used
pg_password="$(openssl rand -hex 24)"
valkey_password="$(openssl rand -hex 24)"
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=${pg_password}/" .env
sed -i "/^DATABASE_URL=/s/:change-me@/:${pg_password}@/" .env
sed -i "s/^VALKEY_PASSWORD=.*/VALKEY_PASSWORD=${valkey_password}/" .env
sed -i "/^VALKEY_URL=/s/:change-me@/:${valkey_password}@/" .env
sed -i "s|^MFA_ENCRYPTION_KEY=.*|MFA_ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env
unset pg_password valkey_password
docker compose up -d --wait              # PostgreSQL and Valkey, on 127.0.0.1 only
npm run db:migrate --workspace apps/api  # applies the database migrations
npm run build --workspace apps/api
npm start --workspace apps/api           # API on http://127.0.0.1:3000
npm run dev --workspace apps/web         # console on http://localhost:5173
```

To open the security console, create an account, turn on two-step verification and promote it:

```bash
npm run admin:grant --workspace apps/api -- you@example.com
```

| Command                                    | What it does                                                               |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| `npm run typecheck`                        | Type-checks every workspace                                                |
| `npm run lint`                             | Lint and formatting check (read-only)                                      |
| `npm test`                                 | Unit and integration tests of every workspace (Docker must be running)     |
| `npm run smoke:api`                        | Boots the compiled API and checks every route family and graceful shutdown |
| `npm run e2e --workspace apps/web`         | Playwright end-to-end tests (see [docs/operations.md](docs/operations.md)) |
| `npm run db:migrate --workspace apps/api`  | Applies the database migrations                                            |
| `npm run admin:grant --workspace apps/api` | Gives the admin role to an existing account                                |
| `npm run brand`                            | Regenerates the README visuals in `assets/`                                |

---

## 📚 Documentation

| Document                                     | Contents                                                       |
| -------------------------------------------- | -------------------------------------------------------------- |
| [docs/architecture.md](docs/architecture.md) | Components, sign-in flow, data model, trust boundaries         |
| [docs/security.md](docs/security.md)         | Threat model, controls, residual risks, personal data (LGPD)   |
| [docs/api.md](docs/api.md)                   | Every route, with request, response and error codes            |
| [docs/operations.md](docs/operations.md)     | Configuration, deployment behind a proxy, keys, metrics, tests |
| [ml/REPORT.md](ml/REPORT.md)                 | Anomaly model evaluation                                       |
| [CHANGELOG.md](CHANGELOG.md)                 | Release history                                                |

### How it was built

The project was delivered in twelve reviewed stages, each one a pull request with tests written before the code:

| Stage | Scope                                                                                    | Pull requests                                                                                                          |
| ----- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1     | Monorepo setup and repository hygiene                                                    | [#2](https://github.com/ADSLustosa/sentinel-auth/pull/2), [#3](https://github.com/ADSLustosa/sentinel-auth/pull/3)     |
| 2     | Docker Compose, NestJS skeleton, health checks, validated configuration                  | [#8](https://github.com/ADSLustosa/sentinel-auth/pull/8)                                                               |
| 3     | Database schema with Prisma                                                              | [#12](https://github.com/ADSLustosa/sentinel-auth/pull/12)                                                             |
| 4     | Sign-up with Argon2id and breached password check                                        | [#19](https://github.com/ADSLustosa/sentinel-auth/pull/19)                                                             |
| 5     | Sign-in, sessions, `__Host-` cookies, session listing and revocation                     | [#21](https://github.com/ADSLustosa/sentinel-auth/pull/21), [#24](https://github.com/ADSLustosa/sentinel-auth/pull/24) |
| 6     | Distributed rate limiting and credential stuffing defense                                | [#26](https://github.com/ADSLustosa/sentinel-auth/pull/26)                                                             |
| 7     | Two-step verification (TOTP, recovery codes) and passkeys                                | [#33](https://github.com/ADSLustosa/sentinel-auth/pull/33)                                                             |
| 8     | Risk engine v1: rules, risk score, device memory, step-up                                | [#34](https://github.com/ADSLustosa/sentinel-auth/pull/34)                                                             |
| 9     | Risk engine v2: ONNX anomaly model with evaluation metrics                               | [#35](https://github.com/ADSLustosa/sentinel-auth/pull/35)                                                             |
| 10    | Admin roles, incidents and the LLM analyst                                               | [#36](https://github.com/ADSLustosa/sentinel-auth/pull/36)                                                             |
| 11    | React security console                                                                   | [#37](https://github.com/ADSLustosa/sentinel-auth/pull/37)                                                             |
| 12    | End-to-end tests, observability, trusted proxies, documentation and the `v1.0.0` release | [#39](https://github.com/ADSLustosa/sentinel-auth/pull/39)                                                             |

---

## 📄 License

[MIT](LICENSE) © ADSLustosa
