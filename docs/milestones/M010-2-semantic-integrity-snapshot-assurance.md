# M010.2 — Semantic integrity and reader snapshots

Status: Merged as pull request #30, commit `e9765264002f048e3ade27f00129d1f6f0b781d2`, on 2026-12-12. Not production. `node:sqlite` stays experimental. Stable-driver selection stays NO-GO.

## Baseline

M010.1 is merged as pull request #29, commit `031803f664a8e4e6a61dd5e44b94d3244a5b6de6`. Both CI checks on that pull request succeeded.

## What was shown

- Study status, study version 0, site status, evidence state, and an activation decision outside the contract return `domain_invariant`. Restore does not replace the destination.
- A site moved to another tenant returns `foreign_key_violation`. A stale audit outcome and a deleted audit link return `invalid_audit_chain`.
- Task version 0 still validates. Plan status is not in the snapshot check. Those gaps are in the matrix. That is what M010.2 observed. M010.3 later rejects those values. This section is not rewritten to claim that M010.2 rejected them.
- Ten rounds: a WAL reader that starts before another connection commits still sees the old row count. A fresh connection sees the new row.
- Ten rounds: replacing the lock after the token matches and before `unlink` leaves the foreign bytes. The result is `lock_not_owned`.
- The 3.3 s and 5.2 s eight-process notes are different runs. The shorter one was an earlier execution. The longer one included the same-key and clash waves. Neither is a percentile.

## Not shown

- Eight readers plus writers as OS processes.
- Ten rounds of eight-process writes.
- Power loss.
- A file-descriptor open that would close the `lstat` race.
- Symlink refusal on this Windows token, because `symlinkSync` returned `EPERM` in M010.

M002.1 remains partial. M002.2 remains blocked.
