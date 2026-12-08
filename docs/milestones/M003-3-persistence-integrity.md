# M003.3 — Persistence integrity

Status: Implemented on `feat/m003-3-persistence-integrity`. Not merged by the implementation agent. Not deployed. Not verified on Forge.

Base: `main` at `2cb1ec2b8c470c7a8f22b8a849d3890dce67e8ad` (M003.2, pull request #13, merged). CI on that main commit succeeded in run `48113865555`.

## Migration contract

`planMigrations` validates every step, then walks from the source version to the supported schema version. It rejects non-positive versions, equal endpoints, backward edges, two exits from one version, edges that are not on that walk, gaps, cycles, and a step that passes the target. The walk is executed only after the plan exists. The result is deep-validated, serialized, and validated again before a file is replaced. `operationalMigrations` is empty. No historical format was invented.

## Replacement and recovery

The adapter writes a temporary file and validates that read-back. Node on Windows cannot rename onto an existing file, so the original is parked at `.holding` and restored if the replacement or the cleanup fails. `.bak` is created only for a migration and is never overwritten.

| Situation                                                     | Behavior                                             |
| ------------------------------------------------------------- | ---------------------------------------------------- |
| Valid original, no temporary file                             | Load the original                                    |
| Valid original, invalid temporary file                        | Delete the temporary file and load the original      |
| Valid original and a different valid temporary file or backup | Fail closed                                          |
| Original missing or corrupt, valid backup, no other candidate | Do not auto-restore. `restoreFromBackup` may copy it |
| Corrupt backup beside a valid original                        | Fail closed                                          |
| Replacement or backup write fails                             | Leave the original bytes                             |

There is no fsync and no multi-process lock.

## Audit chain

The transaction appends the event and its SHA-256 link together. The covered fields are the event fields plus the previous hash. The genesis label is `trialrelay-audit-genesis-v1`. Load rejects a modified, missing, reordered, or relinked event. A historical target does not need to still exist. Recomputing the chain for a rewritten file still produces a consistent file. That is not tamper-proof storage.
