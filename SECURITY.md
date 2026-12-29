# Security policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 1.0.x   | Yes       |

## Reporting a vulnerability

Please report vulnerabilities privately through [GitHub Security Advisories](https://github.com/ADSLustosa/sentinel-auth/security/advisories/new). Do not open a public issue.

Include the affected version or commit, the steps to reproduce and the impact you observed. You will receive an acknowledgement within 5 business days and a status update at least every 14 days until the issue is resolved.

Coordinated disclosure is appreciated: give us a reasonable time to release a fix before publishing details.

## Scope

In scope: the code in this repository (`apps/api`, `apps/web`, `ml/`) and its default configuration.

Out of scope: denial of service by volume, findings that need a compromised host or a leaked `MFA_ENCRYPTION_KEY`, and issues in third-party dependencies that are already public (report those upstream).

The threat model and the accepted residual risks are documented in [docs/security.md](docs/security.md).
