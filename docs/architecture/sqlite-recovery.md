# SQLite recovery

| Case                                             | Observed                                      |
| ------------------------------------------------ | --------------------------------------------- |
| Audit append throws                              | The study insert from that command is absent. |
| `failBeforeCommit`                               | The transaction rolls back.                   |
| Process exits after `INSERT` and before `COMMIT` | The row is absent after restart.              |
| Process exits after `COMMIT`                     | The row is present after restart.             |
| `PRAGMA integrity_check` on a committed file     | `ok`.                                         |
| File replaced with the text `not a database`     | `openSqliteDatabase` throws.                  |
| `CREATE TABLE` then `ROLLBACK`                   | The table is not in `sqlite_master`.          |
| Planted schema version 2                         | Open throws `sqlite_migration_unsupported`.   |

Backup in this spike is a copy of the database file after a checkpoint, plus `integrity_check`. There is no separate backup service. Restoring means putting a known-good file back and opening it again. An interrupted version-1 migration rolls back with the transaction, so the migration row is not recorded.

A database administrator who can rewrite the file can also recompute the audit hashes. No zero-cost independent checkpoint was added. The chain remains tamper-evident only against edits that forget to rebuild it.
