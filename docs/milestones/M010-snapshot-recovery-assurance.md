# M010 — Snapshot and recovery assurance

Status: Local experiments. Not merged. Not production. `node:sqlite` stays experimental. Stable-driver selection stays NO-GO. No platform and no storage engine is selected.

## Baseline

M009.2 is merged as pull request #27, commit `a6622654870d0854e5c5a47c30d92bfda56cfd57`. Its CI runs passed. The suite on that commit was 146 tests.

## What was shown

- With `wal_autocheckpoint = 0`, a committed row stayed in `-wal`. A copy of only the main file did not contain it. `backup()` did. The WAL file was not deleted.
- PASSIVE, FULL, RESTART, and TRUNCATE checkpoints left the row visible. They are not run automatically and are not a backup.
- Four processes creating the same study code produced one apply and three denials. One study row, one idempotency row, four audit events, foreign keys clean, audit chain ok.
- Process exit at eight restore transitions left `.tr-operation`. The next open threw `sqlite_recovery_required`. A later restore did not delete the lock.
- A missing `schema_migrations.version` column is `malformed_schema`. A study status outside `active` is `domain_invariant` and is not restored.
- Ten backup and restore cycles of one study kept the study, the idempotency row, and the audit event.
- Replacing the path after `lstat` and before open makes validation read the replacement. That race is not closed.
- Symlink creation on this Windows token returned `EPERM`. The refusal path is in the validator. CI runs the same test.

## Not shown

- Power loss.
- Percentiles. Each benchmark size is one sample. The 5,000-study create took 104.9 seconds and is outside CI.
- Symlink refusal executed on Windows, because the link could not be created.
- Binding an open file descriptor into `DatabaseSync`.

M002.1 remains partial. M002.2 remains blocked.
