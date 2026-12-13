# Database backup and recovery

Checked on Node.js 24.11.0 with experimental `node:sqlite`. `backup()` calls `sqlite3_backup_init`, `sqlite3_backup_step`, and `sqlite3_backup_finish`. This is a local operator procedure. It is not a managed backup service, and it states no recovery-point objective. Old backups are not deleted automatically.

A file is not restorable merely because SQLite can open it. `validateSqliteDatabase` first requires a regular file. It then opens a `file:` URL with `immutable=1` and `DatabaseSync`'s `readOnly: true`. A missing path is not created. The open does not migrate, repair, or delete sidecars. `null` means the file passed. Any other result is one of these codes:

| Code                    | Meaning                                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `missing_database`      | The path is not there.                                                                                                              |
| `permission_denied`     | The process cannot read the file.                                                                                                   |
| `invalid_backup`        | The path is not a usable TrialRelay database. A directory, an empty file, an empty SQLite file, or a file missing a required table. |
| `integrity_failed`      | The image is malformed or `integrity_check` is not `ok`.                                                                            |
| `unsupported_schema`    | `schema_migrations` is not version 2. Version 1 and version 3 fail here. Validation does not migrate.                               |
| `malformed_schema`      | Version 2 is recorded, but a required column is missing or its declared type differs from `SQLITE_ACCEPTED_COLUMNS`.                |
| `foreign_key_violation` | `foreign_key_check` returns rows.                                                                                                   |
| `invalid_audit_chain`   | Audit metadata, links, order, or hashes do not match the local chain.                                                               |
| `domain_invariant`      | A stored value fails the domain or operational-state contract. See [sqlite-semantic-integrity.md](sqlite-semantic-integrity.md).    |

An unexpected failure throws `sqlite_validation_defect`. That message is the code only. The cause is kept for the developer running the test. It is not a client payload.

The acceptance checks are integrity, schema version, required tables and columns, semantic values, foreign keys, and `verifyAuditChain`. Semantic checks run before the foreign-key check. Another process can replace the path between the existence check and the open. `immutable=1` also does not read uncheckpointed WAL frames that live only in a sidecar. Backup files produced by `backup()` are complete files, and those are what restore validates.

A consistent rewrite of an event and its hash still verifies. That is a limit of the trust model. The chain is not tamper-proof. A privileged file owner can recompute it.

## Backup promotion

`backupSqliteDatabase` opens its own connection to the source and closes that connection on both success and failure. The caller's connection can stay open. The copy is written to a unique `*.tr-staging-*` file, validated, and only then renamed into place. On Windows, rename does not replace an existing file, so the previous backup is first renamed to `*.tr-holding`. If promotion fails before that rename, the previous backup stays where it is. If the previous file has already been moved and the new file cannot be installed, the result is `recovery_required` and the holding file is left in place.

A progress-callback failure deletes the staging file this call created and does not replace the previous backup. A raw copy of the main file while the WAL still holds a commit is not a backup. `backup()` includes that commit. `validateSqliteDatabase` does not read the WAL sidecar. See [ADR-0023](../decisions/ADR-0023-sqlite-snapshot-consistency.md).

Backup and restore create `.tr-operation` with an exclusive create. A second caller gets `operation_busy` and does not delete the first caller's files. Process exit leaves the lock. The next open is `sqlite_recovery_required`.

## Restore

`restoreSqliteDatabase` validates the source, copies it into a unique staging file, validates that copy, and only then installs it. The destination is not modified when validation or staging fails. Installation writes `*.tr-installing`, moves the current destination to `*.tr-holding` when it exists, and renames the staging file into place. The installed file is validated again. A failed post-install check moves the new file to `*.tr-rejected-*` and moves the holding file back when that rename works. Those parked files are not deleted.

`openSqliteDatabase` throws `sqlite_recovery_required` when a holding file, install marker, staging file, or rejected file for that path is present. It does not create a replacement database over an interrupted install.

Results are `restored` or `failed` with one of the validation codes above, or `staging_failed`, `replacement_failed`, `post_install_failed`, `recovery_required`, or `cleanup_failed`. `restored` is returned only after the installed file passes validation and the marker and holding file from that attempt are removed. Cleanup failure leaves both the new destination and the previous holding file. A failed validation does not change the destination bytes and does not create an empty database.

No HTTP restore route exists.

## Operator procedure

Do not delete a file whose role is unclear.

| What you see                                                                                                | What to do                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validateSqliteDatabase` returns null                                                                       | The file meets the local acceptance check.                                                                                                                                                            |
| `missing_database` or `permission_denied`                                                                   | Do not install it. The path was not created.                                                                                                                                                          |
| `invalid_backup`, `malformed_schema`, `integrity_failed`, `foreign_key_violation`, or `invalid_audit_chain` | Do not install it. The current destination was not replaced.                                                                                                                                          |
| `unsupported_schema`                                                                                        | Do not install it. Restore will not migrate it.                                                                                                                                                       |
| `staging_failed` or `replacement_failed`                                                                    | The destination is still the previous file. A later restore of a valid backup can proceed when no sidecar remains.                                                                                    |
| `*.tr-holding`, `*.tr-installing`, or `*.tr-staging-*`                                                      | Stop. The copy in `*.tr-holding` is the previous destination when this procedure moved it. Open is refused until a person identifies which file is current and moves the others out of the directory. |
| `*.tr-rejected-*`                                                                                           | A parked install that failed validation. Keep it until it has been identified. Open is refused while it remains beside the destination.                                                               |
| `cleanup_failed`                                                                                            | The destination passed validation and the previous file is still `*.tr-holding`. Open is refused so the extra file is not ignored.                                                                    |
| `recovery_required`                                                                                         | Do not retry restore until the sidecar files are identified. A retry will not delete them.                                                                                                            |

Power loss during rename was not tested. Durability of a successful rename across power loss is **UNVERIFIED**. POSIX permission bits and Windows ACLs were not changed by this procedure. ACLs remain **UNVERIFIED**.

## What was tested on Windows

| Case                                                            | Result                                                                                                                                        |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Valid backup                                                    | Restore keeps one study, one idempotency row, one audit event, schema version 2, integrity ok, audit chain ok, and no foreign-key violations. |
| Schema version 3                                                | `unsupported_schema`. The planted version stays 3. The destination bytes are unchanged.                                                       |
| Empty SQLite file                                               | `invalid_backup`.                                                                                                                             |
| Truncated image                                                 | `integrity_failed`.                                                                                                                           |
| Deleted audit links, missing audit metadata, or algorithm `md5` | `invalid_audit_chain`.                                                                                                                        |
| Audit outcome changed and the hash left stale                   | `invalid_audit_chain`.                                                                                                                        |
| Audit outcome and hash both rewritten                           | Restore succeeds and the chain verifies. This is the tamper limit above.                                                                      |
| Site row whose study does not exist                             | `foreign_key_violation`. Destination bytes unchanged.                                                                                         |
| `failStaging`                                                   | `staging_failed`. A later restore to a clean path succeeds.                                                                                   |
| Stale `*.tr-staging-*`                                          | `recovery_required`. The stale file is not deleted. A second restore returns the same code.                                                   |
| Destination opened with `DatabaseSync` on Windows               | `replacement_failed`. The original study remains. Linux can rename that open file, and the installed copy still validates.                    |
| Injected replacement failure                                    | `replacement_failed` on both systems. The destination bytes are unchanged and the sidecar is removed.                                         |
| `failCleanup`                                                   | `cleanup_failed`. The new file and `*.tr-holding` both remain. The next open throws `sqlite_recovery_required`.                               |
| `failPostInstall`                                               | `post_install_failed`. The previous destination is put back. A rejected sidecar remains and open is refused.                                  |
| Holding file and install marker                                 | The next open throws `sqlite_recovery_required`. The holding file still has the study.                                                        |
| Progress callback throws                                        | `backup_failed`. The previous backup still has the earlier study count.                                                                       |
| Caller connection left open during backup                       | The promoted file validates and the caller stays `open`.                                                                                      |
| `close()` during an open transaction                            | The uncommitted study is absent after reopen.                                                                                                 |
| Process exit before `COMMIT`                                    | The study is absent. Integrity is ok. Schema version stays 2.                                                                                 |

## Local timing

One run of the M009.1 tests on this Windows machine, Node.js 24.11.0, one synthetic study, backup file 311,296 bytes:

| Step                                        | Observed                      |
| ------------------------------------------- | ----------------------------- |
| Backup promotion                            | 80.5 ms                       |
| Validation                                  | 17.8 ms                       |
| Restore                                     | 135.6 ms                      |
| Graceful shutdown while a callback was held | 50.1 ms until `drain_timeout` |
| Close after that callback was released      | 8.5 ms                        |
| Idle graceful shutdown                      | 10.5 ms                       |
| Test process heap                           | 11,938,912 bytes              |

These are one-process observations, not capacity claims.
