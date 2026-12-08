# ADR-0005: Keep the current evidence machine

- Status: Accepted for the domain package. The longer lifecycle is specified only.
- Date: 2026-12-08

## Context

The product language for evidence is `draft → submitted → under_review → accepted / rejected`. The code enforces `absent`, `submitted`, `accepted`, and `rejected`. Acceptance is already a separate operation from submission. There is no reviewer identity and no store.

## Decision

Do not add `draft` or `under_review` to `applyEvidenceOperation` in this milestone. A new state would look like a review step without a reviewer.

Add `evidenceSatisfiesObligation`, which is true only for `accepted`, so submitted evidence cannot be treated as satisfaction.

Do not persist the entity model in ADR-0004's deferred storage choice.

## Consequences

Existing transition tests stay valid. Documents in `docs/architecture/evidence-lifecycle.md` name the unimplemented states as specified. A later milestone may add them together with a server-derived reviewer id and a concurrency test.

## Unverified

Whether a store can make the current transitions atomic. That is not decided here.
