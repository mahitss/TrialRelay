# ADR-0023: SQLite snapshot consistency

- Status: Accepted for the local experimental adapter.
- Date: 2026-12-13

## Context

`validateSqliteDatabase` opens with `readOnly: true` and `immutable=1`. That open does not create a missing file and does not read WAL frames that exist only in a sidecar. A live database and a finished backup are not the same artifact.

## Decision

- A live operational database may be in WAL mode. Its committed state is the main file plus any WAL frames. Do not validate the main file alone and call that a backup.
- A standalone snapshot is produced only by SQLite's online backup API. `validateSqliteDatabase` is the acceptance check for that snapshot, for a staged copy, and for a file after installation.
- An interrupted installation is the set of sidecars in `sqliteRecoveryBlockers`, including `.tr-operation`. Open fails closed. The operation file is removed only by the process that created it, on a normal return. Process exit leaves it in place.
- Checkpoint modes were measured. They are not run automatically. A checkpoint is not a backup.
- Power-loss durability of rename is unverified. Process exit is not power loss.

## Consequences

Backup while a writer still holds uncheckpointed WAL frames must use `backup()`, which sees those frames. Copying the main file does not. Two backup or restore calls on the same destination cannot both proceed: the second receives `operation_busy` and does not delete the first process's files.

## Evidence

`tests/integration/m010-wal-snapshot.test.ts` and `tests/integration/m010-crash-recovery.test.ts`.
