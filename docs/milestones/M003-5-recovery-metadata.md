# M003.5 — Recovery metadata

Status: Implemented on `fix/m003-5-recovery-metadata`. Not merged by the implementation agent. Not deployed. Not verified on Forge.

Base: `main` at `c58e0cfbe057dc403d2e74eb55fadbc18a69d453` (M003.4, pull request #15, merged). CI on that main commit succeeded in run `48137380324`.

## Commit marker

The `.commit` file is a SHA-256 digest of the destination bytes. It is the commit decision.

| Marker    | Destination        | Other candidates                                          | Result                                                       |
| --------- | ------------------ | --------------------------------------------------------- | ------------------------------------------------------------ |
| Absent    | Valid, no conflict | None that differ                                          | Load the destination                                         |
| Matches   | Valid              | Previous `.holding`, or an identical leftover             | Destination is authoritative; those leftovers may be removed |
| Matches   | Valid              | A different valid temporary file, restore file, or backup | Fail closed. Nothing is deleted                              |
| Mismatch  | Valid              | Any, including `.holding`                                 | `commit_marker_mismatch`. Nothing is deleted                 |
| Malformed | Any                | Any                                                       | `commit_marker_malformed`                                    |
| Present   | Missing            | Any                                                       | `commit_marker_orphaned`. An empty database is not created   |
| Present   | Invalid            | Any                                                       | `commit_state_ambiguous`                                     |

A valid envelope or audit chain does not choose the authoritative copy.

## Backup restoration

`restoreFromBackup` validates the backup, lists every candidate, and refuses the restore when another candidate or a marker makes the choice ambiguous. It then calls the ordinary installation path: write a temporary file, validate it, preserve the previous destination in `.holding` when one exists, install, validate the destination, and write the marker before deleting the previous bytes. A failure before the marker leaves the previous destination and the `.bak` file. A failure after the marker keeps the restored destination.

## Listing

`diagnosePersistence` and `restoreFromBackup` treat a failed directory listing as `recovery_candidate_listing_failed`. They do not continue as if no candidates exist.

## Limits

No `fsync`, no multi-process lock, and no claim of crash-proof or production-ready storage.
