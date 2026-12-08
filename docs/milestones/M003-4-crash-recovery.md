# M003.4 — Crash-state recovery

Status: Implemented on `feat/m003-4-crash-recovery`. Not merged by the implementation agent. Not deployed. Not verified on Forge.

Base: `main` at `813eaabf09affaf38e7ef406143c67c9ba1ecd52` (M003.3, pull request #14, merged). CI on that main commit succeeded in run `48127611005`.

## State machine

Copies are the destination, a `.tmp` candidate, `.holding` (the previous destination), `.restore` (an uncommitted install moved aside during rollback), `.bak` (migration only), and `.commit` (the SHA-256 of the destination bytes).

The commit point is the `.commit` marker, written only after the installed destination has been read back and validated. Until that marker exists, `.holding` is the original and a failure puts it back. After the marker exists, the destination is authoritative even if `.holding` is still present. Open removes that leftover only when the marker matches the destination bytes. It does not choose a file because it is newer or because its audit chain is valid.

| State                                                                                                     | Behavior                                                                                            |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Valid destination only                                                                                    | Load it                                                                                             |
| Valid destination and an invalid temporary file                                                           | Delete the temporary file                                                                           |
| Valid destination and a different valid temporary file, backup, or holding file without a matching marker | Fail closed                                                                                         |
| Matching commit marker                                                                                    | Destination is authoritative; leftovers are cleanup                                                 |
| Missing destination and a lone valid holding file                                                         | Rename it back                                                                                      |
| Missing destination and a temporary file or backup                                                        | Do not promote it                                                                                   |
| Explicit `restoreFromBackup`                                                                              | Copy the backup only when the destination is missing or invalid and no other valid candidate exists |

## Limits

There is no `fsync` and no multi-process lock. A power loss can still lose a rename that the operating system had not flushed. This adapter is not crash-proof, durable, or production-ready.
