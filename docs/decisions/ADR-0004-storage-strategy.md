# ADR-0004: Storage strategy

- Status: Deferred. No engine is selected.
- Date: 2026-12-07

## Context

TrialRelay will need study, site, amendment, evidence, review, readiness, activation, and audit records. M002 compared Forge Key-Value Store and Forge SQL from current documentation. No storage call was executed.

## What is known

- KVS transactions are documented: all operations in the transaction commit or roll back together, at most 25 operations, 4 MB payload, one use of each key.
- Values are limited to 240 KiB. Keys are limited to 500 characters. Data is partitioned by installation.
- The SQL migration guide, retrieved 2026-12-07, says transactions are not yet supported and only one statement runs at a time. Foreign keys are not supported. Production installs are documented at 1 GiB.
- Neither store is documented as a tamper-proof audit log.
- Both have a monthly free allowance and published overage prices.

## Why no choice is made

An evidence transition plus an audit row must be atomic, idempotent, and safe under two concurrent reviewers. KVS documents a transaction API that might carry that shape. This repository has not run it. SQL documents the opposite constraint on multi-statement transactions. Picking SQL now would accept a documented gap. Picking KVS now would treat an unread sandbox result as proof.

## Temporary rule

Do not add `@forge/kvs`, `@forge/sql`, or a schema in the manifest until a development installation runs one concurrent-transition experiment and records the result.

## Unverified

- Conditional writes and conflict behavior.
- What a function timeout does to an open transaction.
- Backup restore procedure beyond the SQL page's statement that databases are backed up periodically.
