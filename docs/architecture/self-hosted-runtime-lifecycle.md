# Self-hosted runtime lifecycle

Designed for a future Node process and implemented for the local SQLite adapter. No public listener was added. The command center remains the loopback JSON demo. `node:sqlite` is experimental. Node 24 is the runtime this repository runs.

## Connection states

| State      | Meaning                                                                                                   | New `transact`                              | Accepted work                                            |
| ---------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------- |
| `open`     | Commands may start.                                                                                       | Accepted onto the single connection queue.  | Runs in order.                                           |
| `closing`  | Graceful shutdown has started, or an emergency close is in progress.                                      | Rejected with `sqlite_shutting_down`.       | Already queued work still runs during graceful shutdown. |
| `closed`   | The handle is closed.                                                                                     | Rejected with `sqlite_connection_unusable`. | None.                                                    |
| `unusable` | Rollback or commit state could not be determined, or a transaction is still open after a failed rollback. | Rejected with `sqlite_connection_unusable`. | Must not continue as a successful command.               |

Legal graceful path: `open` to `closing` to `closed`. A failed rollback goes to `unusable` and does not report `closed`. `close()` can still roll back a leftover transaction and then close the handle. Calling `close()` on an already closed handle does nothing.

## Graceful shutdown

`closeGracefully` is the shutdown operation.

1. Set `closing` before the call yields, so a transaction submitted after that line is rejected.
2. A transaction submitted before that line, including one already queued behind an active callback, stays on the queue.
3. Wait until that queue settles. A callback is not cancelled. A timeout returns `drain_timeout` and leaves the handle open while the callback can still use it. The handle closes only after that callback returns and the queue is idle.
4. If the queue ends with an open transaction or `unusable`, return `unusable` and do not close over that transaction.
5. Otherwise close the handle and return `closed`.

A second `closeGracefully` waits on the same shutdown. After `closed`, another call returns `already_closed`. A thrown callback or a commit failure rejects that command and still allows shutdown to reach `closed` when the rollback succeeded. The command is not reported as applied.

There is no timeout that closes the database out from under a running callback.

## Emergency close

`close()` is not graceful shutdown. It sets an emergency flag, rolls back an open transaction, and closes the handle. A callback that was waiting is not cancelled. When it resumes, its database call fails and its promise rejects. An uncommitted insert is not reported as committed. Queued work that has not started is rejected with `sqlite_connection_unusable`.

## Restart

After a graceful shutdown that followed a committed study, a new `openSqliteDatabase` sees the study, the idempotency row, the audit event, schema version 2, and `integrity_check` ok. A process that exits after `INSERT` and before `COMMIT` leaves the study absent, with integrity ok and schema version 2. The next open succeeds.

Open throws `sqlite_recovery_required` while a restore sidecar remains. That is not a new empty database.

## Other startup rules

A path that is not a database throws from `node:sqlite`. An unsupported schema version throws `sqlite_migration_unsupported` on open. Restore validation will not migrate that file. Lock waits use `busy_timeout` of 5 seconds. Client responses stay on the existing error codes. Logs must not include stack traces, database paths, session cookies, or request bodies. No issuer secret is set.

One local observation is in [database backup and recovery](database-backup-recovery.md). Idle shutdown was 10.5 ms. Shutdown that waited for a held callback returned `drain_timeout` after 50.1 ms and closed 8.5 ms after the callback was released. Those figures are not a capacity claim.
