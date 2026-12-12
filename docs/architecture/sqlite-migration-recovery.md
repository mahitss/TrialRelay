# SQLite migration recovery

`openSqliteDatabase` migrates version 1 to version 2 inside a transaction. A throw before commit leaves version 1. That behavior is the M007.1 test.

`validateSqliteDatabase` does not migrate. Version 1 and version 3 are `unsupported_schema`. A version-2 file whose `schema_migrations.version` column is missing is `malformed_schema`. The column check runs before the version query, so that shape does not throw `sqlite_validation_defect`.

Restore of a version-1 file is refused. Restore of a version-2 snapshot is the supported path.

A child process that exits before the version-2 commit leaves version 1. Exit after that commit leaves version 2 and `integrity_check` ok. Power loss during migration is unverified. See `tests/integration/m010-1-migration-crash.test.ts`.
