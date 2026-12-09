# M003.6 — Recovery cleanup

Status: Implemented on `fix/m003-6-recovery-cleanup`. Not merged by the implementation agent. Not deployed. Not verified on Forge.

Base: `main` at `06174e9be6014f017369b1ae5db013dbefedb067` (M003.5, pull request #16, merged). CI on that main commit succeeded in run `48379906672`.

The commit point is the `.commit` marker written after the installed destination validates. Cleanup is a later step. A matching marker does not by itself authorize deleting every other file.

| Marker         | Destination | Temporary             | Holding               | Restore                           | Backup               | Result                                                                          |
| -------------- | ----------- | --------------------- | --------------------- | --------------------------------- | -------------------- | ------------------------------------------------------------------------------- |
| Absent         | Absent      | Absent                | Absent                | Absent                            | Absent               | Initialize                                                                      |
| Absent         | Valid       | Absent                | Absent                | Absent                            | Absent               | Load                                                                            |
| Matches        | Valid       | Absent                | Absent                | Absent                            | Absent               | Load, then remove the marker                                                    |
| Mismatch       | Valid       | Any                   | Any                   | Any                               | Any                  | Block. Delete nothing                                                           |
| Malformed      | Any         | Any                   | Any                   | Any                               | Any                  | Block. Delete nothing                                                           |
| Present        | Absent      | Any                   | Any                   | Any                               | Any                  | Block. Do not initialize                                                        |
| Present        | Invalid     | Any                   | Any                   | Any                               | Any                  | Block                                                                           |
| Matches        | Valid       | Identical             | Valid previous        | Absent                            | Absent               | Load. Remove the identical temporary file and the holding file, then the marker |
| Matches        | Valid       | Different valid       | Any                   | Any                               | Any                  | Block. Keep the temporary file                                                  |
| Matches        | Valid       | Invalid or unreadable | Any                   | Any                               | Any                  | Block. Keep the temporary file                                                  |
| Matches        | Valid       | Absent                | Invalid or unreadable | Any                               | Any                  | Block. Keep the holding file                                                    |
| Matches        | Valid       | Absent                | Any                   | Invalid, unreadable, or different | Any                  | Block. Keep the restore file                                                    |
| Matches        | Valid       | Absent                | Any                   | Any                               | Different or invalid | Block. Keep the backup                                                          |
| Absent         | Valid       | Several               | Any                   | Any                               | Any                  | Block                                                                           |
| Absent         | Absent      | Absent                | Valid only            | Absent                            | Absent               | Rename holding back to the destination                                          |
| Absent         | Absent      | Absent                | Absent                | Present                           | Absent               | Block                                                                           |
| Absent         | Invalid     | Absent                | Absent                | Absent                            | Valid                | Block until `restoreFromBackup`                                                 |
| Listing failed | Unknown     | Unknown               | Unknown               | Unknown                           | Unknown              | Block                                                                           |

`restoreFromBackup` uses the same classification. Any temporary file, holding file, restore file, or marker blocks the restore. The previous destination and the backup stay byte-for-byte until the shared installation path writes the commit marker.

Injected faults use the in-memory store. The Windows check uses `nodeFileStore` under `os.tmpdir()` with real rename calls. Neither check is a power-loss or `fsync` test.
