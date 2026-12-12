# SQLite schema

Schema version 2. Version 1 creates the tables. Version 2 rebuilds tenant-owned tables so a child row's `tenant_id` and parent id must match the parent row. Parents declare `UNIQUE (tenant_id, id)`. Tasks and amendments also declare `UNIQUE (tenant_id, id, study_id)` so a task cannot point at a site or amendment from another study. Evidence requires the task's site. `ON DELETE RESTRICT` stays. Inconsistent version-1 rows fail the migration with `sqlite_migration_inconsistent` and the version stays 1. An interruption before commit rolls the rebuild back. A schema version above 2 throws `sqlite_migration_unsupported`. Opening a version-2 file does not migrate again.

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
