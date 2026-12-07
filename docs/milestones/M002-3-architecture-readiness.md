# M002.3 — Forge-independent architecture readiness

- Verdict: architecture specification and local invariants only.
- Date: 2026-12-08
- Base: `feat/m002-1-forge-live-validation` at `7bc77fc9ef72a421e03851c4d89197cd301498b2`
- Cost: ₹0
- Forge login was not attempted. No app id was created.

This milestone does not establish live Forge authentication, resolver identity, installation isolation, storage consistency, or deployment readiness. M002.1 remains partial. M002.2 remains blocked.

## What was added

- A domain model that marks each entity as implemented or specified only.
- The enforced evidence machine, plus the longer lifecycle that is not implemented. ADR-0005 records why `draft` and `under_review` were not added.
- Readiness invariants, including that mandatory waivers stay blocked and that only `accepted` evidence satisfies an obligation.
- Tenant rules and additional threat rows for cross-site leakage, concurrent review, and audit rewrite.

## What was not added

A database, a manifest, a resolver, or a change to `decideActivation` or `evaluateReadiness` policy.
