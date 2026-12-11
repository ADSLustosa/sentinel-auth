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
[Planned architecture](#-planned-architecture) ·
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

**Stage 1: monorepo foundation.** No application code yet, by design: the base comes first, so every next stage starts typed, linted, secret-scanned and checked by CI.

| Area              | What is in place                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo          | npm workspaces (`apps/*`, `packages/*`) with a single lockfile                                                                  |
| TypeScript        | Strict base config shared by every workspace; TypeScript 7 (native compiler)                                                    |
| `packages/shared` | Isomorphic package: the compiler **rejects** any Node.js-only or browser-only API in it                                         |
| Code quality      | Biome as linter and formatter                                                                                                   |
| Local guardrails  | pre-commit hooks: gitleaks secret scanning, private key detection, JSON/YAML validation, Biome                                  |
| CI                | GitHub Actions: `Typecheck and lint` and `Secret scan` (full history)                                                           |
| Visual identity   | `tools/brand`: animated banner and diagram generated from design tokens, in English and Portuguese, with reduced-motion support |

### 🔐 Supply-chain hardening

| Decision                                       | Why                                                                                   |
| ---------------------------------------------- | ------------------------------------------------------------------------------------- |
| Actions pinned by commit SHA                   | A tag can be moved to malicious code; a commit cannot                                 |
| `permissions: {}` and read-only tokens per job | A compromised action gets a token that cannot write to the repository                 |
| `ignore-scripts=true`                          | Dependencies cannot run install scripts, a common malware entry point                 |
| `save-exact=true` and `npm ci`                 | The code that runs is exactly the code in `package-lock.json`                         |
| Dependabot with a 7-day cooldown               | New releases wait a week, the window in which compromised packages are usually caught |
| No dependency cache in CI                      | Removes a cache poisoning path between pull requests and `main`                       |
| Signed commits and a protected `main`          | Every change arrives through a reviewed pull request with verified authorship         |

---

## 🧱 Planned architecture

> [!IMPORTANT]
> **Planned.** Nothing in this section exists yet. It is the target that the roadmap builds toward.

```mermaid
flowchart LR
  web["apps/web<br/>React security console"] --> api["apps/api<br/>NestJS"]
  api --> pg[("PostgreSQL<br/>users, credentials,<br/>login events")]
  api --> redis[("Redis<br/>sessions, rate limits")]
  api --> risk["Risk engine<br/>rules + ML anomaly model"]
  risk -. "incidents, off the login path" .-> llm["LLM incident analyst"]
```

Threat detection works in three layers:

| Layer                | What it does                                                                                         | Why it is built this way                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Rules                | Deterministic signals: new device, impossible travel, failure velocity, credential stuffing patterns | Fast, explainable and testable                                                                                           |
| ML anomaly model     | Isolation Forest trained on synthetic data, exported to ONNX and run inside Node.js                  | Catches patterns the rules did not anticipate                                                                            |
| LLM incident analyst | Summarizes incidents for administrators                                                              | Kept **off** the login path: latency, cost, and prompt injection through attacker-controlled fields such as `User-Agent` |

---

## 📍 Roadmap

| Stage | Scope                                                                                      | Status                                                                                                                  |
| ----- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| 1     | Monorepo setup and repository hygiene                                                      | ✅ ([#2](https://github.com/ADSLustosa/sentinel-auth/pull/2), [#3](https://github.com/ADSLustosa/sentinel-auth/pull/3)) |
| 2     | Docker Compose (PostgreSQL, Redis), NestJS skeleton, health check, validated configuration | Planned                                                                                                                 |
| 3     | Database schema with Prisma                                                                | Planned                                                                                                                 |
| 4     | Sign-up with Argon2id and breached password check (k-anonymity)                            | Planned                                                                                                                 |
| 5     | Sign-in, Redis sessions, `__Host-` cookies, session listing and revocation                 | Planned                                                                                                                 |
| 6     | Distributed rate limiting and credential stuffing defense                                  | Planned                                                                                                                 |
| 7     | MFA: TOTP with recovery codes, then passkeys (WebAuthn)                                    | Planned                                                                                                                 |
| 8     | Risk engine v1: rules, risk score and step-up authentication                               | Planned                                                                                                                 |
| 9     | Risk engine v2: ML anomaly model (ONNX) with evaluation metrics                            | Planned                                                                                                                 |
| 10    | LLM incident analyst with prompt injection defenses                                        | Planned                                                                                                                 |
| 11    | React security console                                                                     | Planned                                                                                                                 |
| 12    | End-to-end tests, observability, changelog and `v1.0.0` release                            | Planned                                                                                                                 |

---

## 🚀 Getting started

**Requirements:** Node.js 26 (npm 11 or later) and [pre-commit](https://pre-commit.com/).

```bash
git clone https://github.com/ADSLustosa/sentinel-auth.git
cd sentinel-auth
nvm use            # Node 26, read from .nvmrc
npm ci             # exact versions from package-lock.json
pre-commit install # secret scanning and checks before every commit
```

| Command             | What it does                                |
| ------------------- | ------------------------------------------- |
| `npm run typecheck` | Type-checks every workspace                 |
| `npm run lint`      | Lint and formatting check (read-only)       |
| `npm run lint:fix`  | Applies safe lint and formatting fixes      |
| `npm run brand`     | Regenerates the README visuals in `assets/` |

---

## 📄 License

[MIT](LICENSE) © ADSLustosa
