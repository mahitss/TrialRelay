# ADR-0022: Restore staging and graceful shutdown

- Status: Accepted for the local experimental adapter.
- Date: 2026-12-12

## Context

M009 checked SQLite integrity and then copied a backup onto the destination. `close()` rolled back an open transaction immediately. Neither behavior is a safe restore or a graceful shutdown. Windows `rename` does not replace an existing file.

## Decision

A backup or restore is accepted only after `validateSqliteDatabase` passes on a staged copy and again after installation. The previous destination is moved aside, not overwritten, and it is deleted only after the installed file validates and that delete is the cleanup of a file this attempt moved. Sidecar files block `openSqliteDatabase`. An uncertain install returns `recovery_required` or `cleanup_failed`, never `restored`.

`closeGracefully` stops new work, drains work already queued, and closes only after that drain. A timeout does not close the handle. `close()` remains an emergency rollback and does not report an uncommitted transaction as committed.

## Consequences

Operators must identify sidecar files before the database will open again. Power-loss durability of rename is unverified. The driver remains the experimental `node:sqlite` module. No production restore API was added.

M009.2 opens validation with `readOnly: true` and `immutable=1`. A missing path is not created. Expected invalid files return a code. An unexpected failure throws `sqlite_validation_defect` instead of being reported as `invalid_backup`. M010 keeps that open for standalone snapshots and uses the backup API for a live WAL database. See [ADR-0023](ADR-0023-sqlite-snapshot-consistency.md).

## Evidence

[Database backup and recovery](../architecture/database-backup-recovery.md) and [self-hosted runtime lifecycle](../architecture/self-hosted-runtime-lifecycle.md).
