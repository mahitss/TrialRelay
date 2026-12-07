# Changelog

## Unreleased

### M001.1 — Review remediation

- Mandatory `waived` requirements block readiness until a server-validated waiver record exists. Client-supplied actor and waiver fields are ignored.
- CI runs on pull requests to `main`, pushes to `main`, and pushes to `feat/**`, `fix/**`, `docs/**`, and `chore/**` branches.

### M001 — Engineering foundation

- Added product, architecture, security, and milestone documentation.
- Recorded ADR-0001 (Forge-first modular monolith) and ADR-0002 (deterministic readiness and human-authorized activation).
- Added `@trialrelay/domain` with identifier, tenant, readiness, evidence, and activation policies.
- Added strict TypeScript, ESLint, Prettier, unit tests, a secret scan, and a least-privilege GitHub Actions workflow.
- Reserved `apps/forge-app` without registering a Forge app or declaring scopes.

No Forge deployment, persistence, or user interface is included.
