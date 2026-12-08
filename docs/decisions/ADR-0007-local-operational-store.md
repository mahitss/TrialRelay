# ADR-0007: Local operational store for M003

- Status: Accepted for local development and tests. Forge storage remains deferred by ADR-0004.
- Date: 2026-12-08

## Context

The operational core needs a tenant-scoped store, optimistic versions, idempotency, and rollback. Forge KVS and SQL have not been proven with a logged-in app.

## Decision

Use an in-process transactional store. Tests use memory. A JSON file adapter writes a versioned envelope only after the in-memory transaction succeeds. Both run one transaction at a time in a single process. A command that presents a stale version conflicts. A thrown error restores the previous memory state and does not keep the idempotency record.

M003.1 file rules:

- A missing file starts as an empty database.
- An existing file that is empty, malformed, the wrong shape, or a schema version other than 1 throws. The file is left in place.
- Writes use a unique temporary name and then `rename`. A leftover temporary file is not loaded.
- If the write throws, memory returns to the snapshot taken at the start of the transaction.
- `rename` is not an fsync, and the adapter does not claim crash durability. Two processes must not share one file.

This is not multi-process isolation, not Forge storage, and not a tamper-proof audit log. ADR-0004 remains deferred.

## Consequences

The application depends on ports, not on a database driver. Replacing the adapter later does not require moving business rules into Forge.
