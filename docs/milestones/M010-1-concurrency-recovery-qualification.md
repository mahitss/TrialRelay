# M010.1 — Concurrency and lock ownership

Status: Merged. Pull request #29. Merge commit `031803f664a8e4e6a61dd5e44b94d3244a5b6de6` on 2026-12-12. CI runs [49024016798](https://github.com/mahitss/TrialRelay/actions/runs/49024016798) and [49024037819](https://github.com/mahitss/TrialRelay/actions/runs/49024037819) passed. Not production. `node:sqlite` stays experimental. Stable-driver selection stays NO-GO.

## Baseline

M010 is merged as pull request #28, commit `2577614d23f7dad33b5e7e5fc6c55a9df77c7dc7`. Both CI checks on that pull request succeeded.

## What was shown

- Replacing or deleting the operation lock before release does not delete a foreign lock and does not recreate a deleted one. The result is `lock_not_owned`.
- Two OS processes starting together against one destination: one `promoted`, one `operation_busy`. The backup validates and has the committed study.
- Eight processes with one study code: one `applied`, seven `denied`. Eight with one idempotency key and one payload: one `applied`, seven `duplicate`. Eight with one key and different codes: one `applied`, seven `conflict`.
- A second connection's `BEGIN IMMEDIATE` fails with `database is locked` after the 200 ms busy timeout while another process holds the write. An uncommitted insert is not required for that wait. The committed row remains.
- A backup taken while another connection holds an uncommitted insert does not show that insert after rollback.
- Migration `process.exit` before commit leaves schema version 1. Exit after commit leaves version 2 and `integrity_check` ok. A later open migrates the version-1 file to version 2.

## Not shown

- Ten rounds of every contention shape.
- Percentiles. The M010 size samples remain one run each.
- Power loss.
- A reader process held across a writer commit as a separate long-lived snapshot test beyond the busy-timeout reader in the same test.

M002.1 remains partial. M002.2 remains blocked.
