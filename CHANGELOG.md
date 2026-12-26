# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-28

First release.

### Added

- Sign-up with Argon2id hashing, NFKC normalization, a 15 to 128 character policy and a k-anonymity breached password check that fails closed.
- Sign-in with opaque server-side sessions in Valkey, `__Host-` cookies, idle and absolute timeouts, session listing and remote sign-out.
- Distributed rate limiting with sliding windows per IP, per account and service-wide, a defense mode for credential stuffing waves, and fail-closed behavior when Valkey is down.
- Two-step verification with TOTP (RFC 6238): secrets sealed with AES-256-GCM, single-use codes, recovery codes stored as digests, a short-lived challenge between the password and the code.
- Passkeys (WebAuthn) for passwordless, phishing-resistant sign-in, with user verification and a signature counter check.
- Risk engine: explainable rules, device memory, a 0 to 100 score with reasons and allow, step-up and block decisions recorded for every attempt.
- Isolation Forest anomaly model trained on synthetic data, exported to ONNX, verified by SHA-256 and run inside the API, with a Python to Node parity test.
- Admin role, incidents grouped per account and kind, and an optional LLM incident analyst (Claude API) with prompt injection defenses.
- React security console for users and administrators.
- Trusted proxy list, server-generated request IDs, Prometheus metrics behind a token and the `admin:grant` command.
- Playwright end-to-end tests in CI against PostgreSQL 18 and Valkey 9.
- Architecture, security model, API and operations documentation.

### Security

- `mysql2` pinned to 3.25.0 under `prisma` through a scoped override (GHSA-f763-mv98-7rv9) until the Prisma 8 upgrade.

[1.0.0]: https://github.com/ADSLustosa/sentinel-auth/releases/tag/v1.0.0
