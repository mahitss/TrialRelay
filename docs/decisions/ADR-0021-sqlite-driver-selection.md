# ADR-0021: SQLite driver selection

- Status: No stable driver is selected.
- Date: 2026-12-12

## Context

`node:sqlite` implements the local transactional spike and now the online backup used by the recovery tests. Node marks the module experimental. `better-sqlite3@11.10.0` was blocked in M007 by pnpm's ignored-build rule. WASM drivers were not installed.

## Decision

**NO-GO** for selecting a stable SQLite driver. Keep `node:sqlite` for local experiments, including `backup()`. Do not approve native build scripts. Do not add `better-sqlite3`, `sqlite3`, `sql.js`, or `@sqlite.org/sqlite-wasm` in this milestone. M009.1 did not change this decision.

## Consequences

Production storage remains unselected. A later driver change needs a reviewed version, license, and install script, plus the existing concurrency and backup tests on that driver.

## Evidence

[SQLite driver assessment](../architecture/sqlite-driver-assessment.md) and [database backup and recovery](../architecture/database-backup-recovery.md).
