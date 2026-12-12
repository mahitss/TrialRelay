# SQLite schema

Schema version 1. `schema_migrations` records applied versions. Forward-only: a higher version than this build throws `sqlite_migration_unsupported`. A gap throws `sqlite_migration_gap`. DDL for version 1 runs inside a transaction. SQLite rolls back that DDL if the transaction does not commit.

Every tenant-owned table has `tenant_id`. Foreign keys use `ON DELETE RESTRICT`. `PRAGMA foreign_keys` is on for each connection.

Unique constraints:

- Study code per tenant.
- Site code per study.
- Amendment code per tenant.
- One plan per amendment.
- Obligation code per plan.
- Task per site, amendment, and obligation code.
- One evidence row per task.
- Idempotency key per tenant.
- Audit event id.

`saveSite`, `saveEvidence`, and `savePlan` update only when `version` is the previous version. Zero changed rows throw `sqlite_version_conflict` and the transaction rolls back.

There is no delete API. Restricted foreign keys stop a parent from disappearing while a child row exists.
