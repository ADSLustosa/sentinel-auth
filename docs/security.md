# Security model

This document lists what sentinel-auth protects, against whom, how each threat is handled and what remains. Every control listed here is covered by automated tests in `apps/api/test` or `apps/web/e2e`.

## Assets

| Asset                        | Why it matters                                               |
| ---------------------------- | ------------------------------------------------------------ |
| User accounts                | Taking one over gives full access to the user's data         |
| Passwords and second factors | Reused elsewhere; a leak spreads beyond this service         |
| Sessions                     | A stolen session is an account takeover without the password |
| Sign-in history              | Personal data (IP, device) protected by the LGPD             |
| Admin console                | Shows every account's activity                               |
| `MFA_ENCRYPTION_KEY`         | Opens the TOTP secrets if leaked together with the database  |

## Attackers considered

- **Remote, unauthenticated:** credential stuffing, brute force, enumeration, CSRF, phishing pages.
- **Holder of a leaked password:** valid credentials from another breach.
- **Holder of a stolen session cookie:** malware or a shared computer.
- **Attacker controlling request fields:** User-Agent, headers and bodies crafted to inject commands or prompts.
- **Reader of a database backup:** full copy of PostgreSQL, without the application secrets.

## Threats and controls

| Threat                               | Controls                                                                                                                         | Tests                                           |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Credential stuffing                  | Per-IP (20/min), per-account (5 failures/15 min) and global (100/min) windows; defense mode (5/IP/min); risk engine              | `sign-in-limits`, `risk-sign-in`                |
| Brute force on second factors        | 5 attempts per challenge, 5 failures per account per 15 min across challenges, single-use codes                                  | `mfa-sign-in`, `mfa-enrollment`                 |
| Account enumeration                  | Same answers and same Argon2id cost for unknown emails; risk blocks answer like wrong passwords                                  | `sign-in`, `sign-up`, `risk-sign-in`            |
| Reused or breached passwords         | k-anonymity breached password check at sign-up (fails closed); 15-character minimum                                              | `breached-password`, `sign-up`                  |
| Session theft                        | Opaque 256-bit tokens, stored as SHA-256; `__Host-` cookies, `HttpOnly`, `Secure`, `SameSite=Strict`; idle and absolute timeouts | `session-store`, `session`, `cookies`           |
| Session fixation and cookie tossing  | New session at every sign-in; a cookie sent twice is rejected                                                                    | `cookies`, `sign-in`                            |
| CSRF                                 | `SameSite=Strict`; global guard checks `Origin`, then `Sec-Fetch-Site`, on every state-changing route                            | `origin`                                        |
| Phishing                             | Passkeys bound to the origin and RP ID; user verification required                                                               | `passkeys`, E2E                                 |
| Stolen session changing security     | Password re-entry before MFA or passkey changes; second factor to disable or rotate codes; other sessions end after each change  | `mfa-enrollment`, `passkeys`                    |
| Replay of codes and challenges       | TOTP step claimed atomically; recovery codes marked used atomically; WebAuthn challenges read once (`GETDEL`)                    | `mfa-enrollment`, `mfa-sign-in`, `passkeys`     |
| Cloned authenticator                 | Signature counter must advance (0 allowed for authenticators that never count)                                                   | `passkeys`                                      |
| Database leak                        | Argon2id hashes; SHA-256 for tokens, device cookies and recovery codes; TOTP secrets sealed with AES-256-GCM bound to the user   | `secret-box`, `mfa-enrollment`, `session-store` |
| Rate limiter outage                  | Fails closed: 503 instead of unlimited attempts                                                                                  | `sign-in-unavailable`, smoke test               |
| Spoofed client IP                    | `X-Forwarded-For` honoured only from `TRUST_PROXY`                                                                               | `production-hardening`                          |
| Header injection through request IDs | Request IDs generated by the server; incoming values ignored                                                                     | `production-hardening`                          |
| Prompt injection into the analyst    | Off the sign-in path; pseudonymized, sanitized, length-capped input framed as untrusted data; JSON schema; links removed         | `admin-incidents`                               |
| Tampered model file                  | SHA-256 checked against the committed contract before loading; rules keep working without the model                              | `anomaly-model`                                 |
| Privilege escalation                 | No HTTP route grants roles; admins need a second factor; admin answers are never cached                                          | `admin-incidents`, `grant-admin`                |
| Configuration leaks                  | Zod validation at startup; error messages name the variable, never the value                                                     | `config`                                        |
| Supply chain                         | Pinned actions and images, exact versions, 7-day cooldown, `ignore-scripts`, production audit in CI, gitleaks                    | CI                                              |

## Residual risks

These are known and accepted, with the reason:

| Risk                                                             | Why it remains                                                                            | Mitigation path                                                     |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| A step-up on an account without a second factor is let through   | There is nothing to ask for; blocking would lock out legitimate users on every new device | Encourage MFA in the console; email verification as a future factor |
| The anomaly model was trained on synthetic data                  | No real traffic is available for an open project                                          | Retrain on real, anonymized events before production use            |
| Impossible travel is not detected                                | It needs a GeoIP database with its own license                                            | Add a GeoIP signal behind the same `AnomalyScorer` interface        |
| In-memory metrics are per instance                               | Prometheus scrapes every instance and sums                                                | None needed                                                         |
| Two concurrent sign-ins at the session cap can leave 11 sessions | Strict enforcement would need a lock on the hot path                                      | The extra session still expires normally                            |
| The LLM can still produce a misleading summary                   | Validation checks the format, not the truth                                               | The console labels the summary as AI-generated and advisory         |
| `MFA_ENCRYPTION_KEY` rotation is manual                          | Versioned sealing (`v1.`) supports a future key ring                                      | Add `v2.` with a key ID when rotation is needed                     |

## Personal data (LGPD)

| Data                                | Purpose                                | Retention                                                                                        |
| ----------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Email                               | Account identifier                     | While the account exists                                                                         |
| IP and User-Agent in sessions       | Device list and session security       | While the session lives, at most 8 hours                                                         |
| IP and User-Agent in sign-in events | Fraud prevention (legitimate interest) | Defined by the operator; deleting a user keeps events anonymous (`user_id` set to null)          |
| Data sent to the analyst            | Incident summary                       | Pseudonymized: account hash and network prefix only; nothing is sent without `ANTHROPIC_API_KEY` |

Deleting an account cascades to credentials, sessions are revoked by expiry, and sign-in events lose the link to the person.
