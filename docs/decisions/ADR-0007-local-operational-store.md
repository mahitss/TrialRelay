# ADR-0007: Local operational store for M003

- Status: Accepted for local development and tests. Forge storage remains deferred by ADR-0004.
- Date: 2026-12-08

## Context

The operational core needs a tenant-scoped store, optimistic versions, idempotency, and rollback. Forge KVS and SQL have not been proven with a logged-in app.

## Decision

Use an in-process transactional store. Tests use memory. A JSON file adapter writes a versioned envelope only after the in-memory transaction succeeds. Both run one transaction at a time in a single process. A command that presents a stale version conflicts. A thrown error restores the previous memory state and does not keep the idempotency record.

M003.3 replacement, which M003.2 did not do:

- `planMigrations` builds the chain by matching `fromVersion` to the current version. It does not sort and skip. Versions must be positive safe integers. Edges must move forward. Duplicate outgoing edges, unused entries, gaps, cycles, and steps past the target are rejected. `operationalMigrations` stays empty.
- A save writes a temporary file, reads it back, and validates it before the destination changes. On Windows, `rename` does not replace an existing file, so the original is moved to `.holding`. The destination is read back and validated before a `.commit` marker is written. `.holding` is removed only after that marker. M003.4 corrected M003.3, which deleted `.holding` before that validation.
- `.bak` is written only for an explicit migration and only when that path is absent. Open does not choose between a valid original and a different valid backup or temporary file. `restoreFromBackup` installs a valid backup through the commit protocol only when the destination is missing or invalid and no other valid candidate or commit marker is present. A bad marker blocks startup. A matching marker does not delete an invalid or unreadable candidate.
- There is no fsync. Two processes must not share the file.

M003.2 file rules, which M003.1 did not have:

- Schema version 1 and validator version 1. An unsupported schema or validator version throws.
- `validateOperationalState` checks every collection, field, identifier, enum, relationship, duplicate id, natural key, and sequence. It rebuilds the state from those checks.
- `operationalMigrations` is empty. `migrateOperationalFile` can apply a future migration, then validate, then replace the file. A failure leaves the original bytes in place. A success also writes a `.bak` copy of the original. That backup is not crash-durable.
- Collection limits are in `OPERATIONAL_LIMITS`. A local timing check of 10, 100, and 500 studies measured 0.2 ms, 0.6 ms, and 4.0 ms on the development machine. That is not a production capacity claim.

M003.1 file rules:

- A missing file starts as an empty database.
- An existing file that is empty, malformed, the wrong shape, or a schema version other than 1 throws. The file is left in place.
- Writes use a unique temporary name and then `rename`. A leftover temporary file is not loaded.
- If the write throws, memory returns to the snapshot taken at the start of the transaction.
- `rename` is not an fsync, and the adapter does not claim crash durability. Two processes must not share one file.

This is not multi-process isolation, not Forge storage, and not a tamper-proof audit log. ADR-0004 remains deferred.

## Consequences

The application depends on ports, not on a database driver. Replacing the adapter later does not require moving business rules into Forge.
