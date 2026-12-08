# ADR-0007: Local operational store for M003

- Status: Accepted for local development and tests. Forge storage remains deferred by ADR-0004.
- Date: 2026-12-08

## Context

The operational core needs a tenant-scoped store, optimistic versions, idempotency, and rollback. Forge KVS and SQL have not been proven with a logged-in app.

## Decision

Use an in-process transactional store. Tests use memory. A JSON file adapter persists the same state with a write only after commit. Both run one transaction at a time in a single process. A command that presents a stale version conflicts. A repeated idempotency key does not apply twice. A thrown error restores the previous state.

This is not multi-process isolation, not Forge storage, and not a tamper-proof audit log.

## Consequences

The application depends on ports, not on a database driver. Replacing the adapter later does not require moving business rules into Forge.
