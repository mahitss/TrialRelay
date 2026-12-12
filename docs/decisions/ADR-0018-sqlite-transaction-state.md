# ADR-0018: SQLite transaction state

- Status: Accepted for the local spike.
- Date: 2026-12-12

## Context

M007 set a finished flag before `COMMIT`. If `COMMIT` threw, rollback was skipped and the transaction could stay open.

## Options

Always roll back after a commit error. Or read the driver's transaction flag and branch.

## Decision

On Node.js 24.11.0, `DatabaseSync.isTransaction` and `isOpen` are real properties. After `COMMIT` throws, the adapter rolls back only when `isTransaction` is still true. When it is false, the commit is reported as `sqlite_commit_acknowledged` and the result is not returned as a fresh success from that call. When the flag is not a boolean, the connection becomes unusable and the outcome is `sqlite_commit_unknown`. A failed rollback does the same.

## Consequences

Callers must retry with the same idempotency key after `sqlite_commit_acknowledged`. They must discard the connection after `sqlite_commit_unknown` or `sqlite_rollback_failed`. This does not make `node:sqlite` a stable production API.
