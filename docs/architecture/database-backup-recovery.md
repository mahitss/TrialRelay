# Database backup and recovery

Checked 2026-12-12 with Node.js 24.11.0 and `node:sqlite` `backup()`, which calls `sqlite3_backup_init`, `sqlite3_backup_step`, and `sqlite3_backup_finish`. The API is experimental. This is an operator procedure for the local spike, not a managed backup service.

## Procedure

1. Call `backupSqliteDatabase(source, destination)`. It sets `busy_timeout` and copies through the backup API. The source may stay open for other work on that connection. Writes from other connections restart the copy, per the Node sqlite documentation.
2. Run `inspectSqliteDatabase` on the destination. Accept it only when `integrity` is `ok`, the schema version is 2, `foreignKeyViolations` is 0, and `auditChainOk` is true.
3. Restore with `restoreSqliteDatabase`. A file that is not a database, including a truncated file, fails as `sqlite_backup_corrupt` and is not copied onto the destination.
4. Keep backup files outside the process working directory, readable only by the operator account. Retention is an operator choice. This repo does not delete old backups.
5. POSIX permission bits were not tested. This machine is Windows. File ACLs are **UNVERIFIED**.

## What was tested

| Case                                                      | Result                                                                                                                                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Backup after a committed study                            | Restore has that study, one idempotency row, one audit event, schema version 2, `integrity_check` ok, audit chain ok, and no foreign-key violations. A later study on the primary is absent from the backup. |
| Commit left in the WAL, then a copy of only the main file | The copy has no `marker` table. `backup()` of the same open connection has the inserted row.                                                                                                                 |
| File contents `not a database`                            | Restore throws `sqlite_backup_corrupt`.                                                                                                                                                                      |
| Backup progress callback throws                           | The promise rejects. A file that was then overwritten with the bytes `partial` is also refused.                                                                                                              |
| `close()` while a transaction is waiting                  | The study inserted in that transaction is absent after reopen.                                                                                                                                               |
| Process exits after `INSERT` and before `COMMIT`          | The study is absent. `integrity_check` is ok and the schema version stays 2.                                                                                                                                 |

A privileged file owner can still replace the database and recompute the audit hashes. The chain detects an edit that forgets to rebuild those hashes. It is not immutable storage.
