# Local SQLite operations

This is the operator procedure for the experimental adapter on a machine you already run. It is not a production restore service.

## Backup

Call `backupSqliteDatabase(source, destination)`. It takes an operation lock, copies with SQLite's backup API, validates the copy, and renames it into place. Do not copy the main file while `-wal` exists and call that a backup.

## Verify

`validateSqliteDatabase` returns `null` only for a standalone file that passes integrity, schema version 2, columns, foreign keys, the local audit chain, and the value checks. It does not read a WAL sidecar.

## Restore

`restoreSqliteDatabase` validates the backup, stages it, and installs it. `restored` means the new destination validated and this attempt's marker and holding file were removed.

## WAL and SHM

`-wal` and `-shm` beside a live database are part of that database. Leave them. A checkpoint is not a backup. Measured checkpoint modes on this machine, with one committed row, were PASSIVE, FULL, and RESTART with busy 0, and TRUNCATE with log 0. The row stayed visible. Those numbers are one run.

## Markers

| Name             | Meaning                                                                       |
| ---------------- | ----------------------------------------------------------------------------- |
| `.tr-operation`  | A backup or restore is in progress, or the process exited before releasing it |
| `.tr-staging-*`  | A copy that has not been installed                                            |
| `.tr-installing` | Installation started                                                          |
| `.tr-holding`    | The previous destination                                                      |
| `.tr-rejected-*` | A parked file that failed validation                                          |

## Typed failures

`missing_database`, `permission_denied`, `invalid_backup`, `malformed_schema`, `unsupported_schema`, `integrity_failed`, `foreign_key_violation`, `invalid_audit_chain`, `domain_invariant`, `operation_busy`, `staging_failed`, `replacement_failed`, `post_install_failed`, `recovery_required`, `cleanup_failed`.

`operation_busy` means the lock is already held. Do not delete it to retry. `recovery_required` means more than one candidate is present. Do not delete unknown files.

## Restart

Open throws `sqlite_recovery_required` while any sidecar above is present. Read the files. Keep every copy until you know which one is current. Stop and ask for review when two database files both look valid.

Do not delete a sidecar because startup is inconvenient.
