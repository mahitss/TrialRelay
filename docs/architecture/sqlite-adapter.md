# SQLite adapter

Status: Local spike on Node.js 24.11.0, SQLite 3.50.4, driver `node:sqlite`. The driver API is marked experimental by Node. No extra npm package was added.

`openSqliteDatabase` implements `OperationalDatabase.transact`. Each call runs `BEGIN IMMEDIATE` and either `COMMIT` or `ROLLBACK`. Calls on one connection are ordered so a second call does not start a nested transaction. Exclusion between connections and processes is SQLite's lock, with `busy_timeout` of 5000 ms and WAL journaling. The timeout is set before `journal_mode`, because changing the journal needs the same lock.

`DatabaseSync.isTransaction` and `isOpen` are the only transaction-state fields this build exposes. They are instance properties on Node.js 24.11.0. If `COMMIT` throws while `isTransaction` is still true, the adapter rolls the transaction back. If `isTransaction` is false, the commit reached SQLite and the error is `sqlite_commit_acknowledged`, not a rollback. If the flag is neither, the connection is marked unusable and the outcome is `sqlite_commit_unknown`. A failed `ROLLBACK` also marks the connection unusable. A later command on that object is rejected.

The adapter does not replace the JSON demo file. The command center still uses JSON.

`backupSqliteDatabase` copies through Node's `backup()` API. `restoreSqliteDatabase` refuses a file that fails `integrity_check`. A copy of the main file while the WAL still holds a commit is not a backup. See [database backup and recovery](database-backup-recovery.md). The driver remains experimental. [ADR-0021](../decisions/ADR-0021-sqlite-driver-selection.md) does not select a stable driver.

A thrown error before commit rolls the transaction back (`not_committed`). A returned result means the commit finished (`committed`). This adapter does not use `committed_follow_up_required`. A crash after a successful commit leaves the row. A crash before commit leaves no row. A client timeout is not treated as proof of rollback.
