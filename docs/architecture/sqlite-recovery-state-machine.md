# SQLite recovery state machine

Process exit was used. Power loss was not.

| State                     | Files                              | Open    | Backup or restore                       | What to preserve                                                                                       |
| ------------------------- | ---------------------------------- | ------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Idle                      | Destination only                   | Allowed | Allowed                                 | The destination                                                                                        |
| Operation held            | `.tr-operation`                    | Refused | `operation_busy`                        | The lock. Do not delete it unless you know the process is gone and you have identified the destination |
| Staging                   | `.tr-staging-*` and the lock       | Refused | `recovery_required` or `operation_busy` | Staging file and destination                                                                           |
| Marker                    | `.tr-installing`                   | Refused | Refused                                 | Marker and destination                                                                                 |
| Holding                   | Destination moved to `.tr-holding` | Refused | Refused                                 | Both copies                                                                                            |
| Installed, marker remains | New destination, holding, marker   | Refused | Refused                                 | Both copies and the marker                                                                             |
| Cleanup pending           | New destination and holding        | Refused | Refused                                 | Both copies                                                                                            |
| Clean                     | Destination only, lock released    | Allowed | Allowed                                 | The destination                                                                                        |

`tests/integration/m010-crash-recovery.test.ts` exits the child at `before-staging`, `during-staging`, `after-staging`, `after-marker`, `after-holding`, `after-installed`, `after-marker-removed`, and `after-cleanup`. Each left `.tr-operation` and the next open threw `sqlite_recovery_required`. A later restore did not delete that lock. M010.1 deletes that file only when the random token still matches the process that created it. M010.3 rechecked that read and `unlink` and did not find a compare-and-unlink in `node:fs`. The last gap is still there. See [sqlite-operation-locks.md](sqlite-operation-locks.md).

Some of the fifteen named instants are the same filesystem state because the process does not yield between them. Those are not separate crash points.
