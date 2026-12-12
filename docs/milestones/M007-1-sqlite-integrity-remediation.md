# M007.1 — SQLite integrity remediation

Status: Local remediation. Not merged. SQLite is still not the production store.

## Baseline

`origin/main` is `e04fdd59a610fd0d9866d2ea29869679bc058eaf`, the merge of pull request #22 on 2026-12-12.

## What changed

`COMMIT` is no longer marked finished before the call returns. A commit error with the transaction still open rolls back. A commit error after SQLite has left the transaction is `sqlite_commit_acknowledged`. A failed rollback marks the connection unusable.

Schema version 2 adds composite foreign keys so a child cannot name another tenant's parent, and a task or amendment cannot mix studies. Direct SQL tests reject those writes. Version-1 rows are copied forward. An interrupted migration stays on version 1.

## Verdict

**CONDITIONAL GO** for the local spike only.

The reviewed transaction and tenant-relationship bugs are covered by tests on this machine. `node:sqlite` is still experimental. A file owner can still rewrite the database. M002.1 remains partial. M002.2 remains blocked.
