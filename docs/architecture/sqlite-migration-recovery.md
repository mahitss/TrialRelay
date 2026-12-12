# SQLite migration recovery

`openSqliteDatabase` migrates version 1 to version 2 inside a transaction. A throw before commit leaves version 1. That behavior is the M007.1 test.

`validateSqliteDatabase` does not migrate. Version 1 and version 3 are `unsupported_schema`. A version-2 file whose `schema_migrations.version` column is missing is `malformed_schema`. The column check runs before the version query, so that shape does not throw `sqlite_validation_defect`.

Restore of a version-1 file is refused. Restore of a version-2 snapshot is the supported path.

A process kill during migration was not added as a new experiment beyond the existing rollback test. Power loss during migration is unverified.
