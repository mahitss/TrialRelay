# M002.4 — Authorization contracts and evidence concurrency

- Date: 2026-12-08
- Base: `feat/m002-1-forge-live-validation` at `c91405089667cf3ef418b153482cd82a455d83a0`
- Cost: ₹0
- Forge login was not attempted. No app was registered.

This milestone adds domain contracts. It does not establish trusted Forge authentication, live installation isolation, atomic writes, or tamper-proof audit history. M003 was not started. PR #4 was not merged.

## Contracts

- A missing context, an unknown actor type, a tenant mismatch, a site mismatch, a missing permission, and a non-human review or activation are denied.
- `policy_allowed` is not authentication.
- A versioned evidence command returns `applied`, `duplicate`, `conflict`, or `invalid_transition`. The function does not lock concurrent callers.
- An audit event can be appended onto a new array. The previous array is left unchanged. No hash is stored.

ADR-0004 and ADR-0005 are unchanged. ADR-0006 records the policy-context decision.
