# M010.3 — Semantic validation and process isolation

Status: CONDITIONAL GO for the local checks below. Not merged. Not production. `node:sqlite` stays experimental. Stable-driver selection stays NO-GO.

## Baseline

M010.2 is merged as pull request #30, commit `e9765264002f048e3ade27f00129d1f6f0b781d2`. Both CI checks on that pull request succeeded. The suite on that commit was 193 passing tests. This machine is Windows x64, Node v24.11.0, pnpm 12.18.0, SQLite 3.50.4.

## What was shown on Windows

- Snapshot validation rejects task version 0, a negative version, `1.5`, and a non-numeric version. A missing task version column and a `TEXT` version column are `malformed_schema`. Version 4 still passes. `tests/integration/m010-3-semantic-validation.test.ts`.
- Plan status must be one of `planStatuses`. An empty status, `retired`, and an approved plan with a null approver are `domain_invariant`. `draft` and `approved` pass. A null status is rejected by SQLite and the stored status stays `approved`.
- Identifier fixtures cover tenant, study, site, protocol, amendment, plan, task, evidence, activation, and audit event ids, plus actor, approver, submitter, correlation, command id, and idempotency key. Each uses one mutation. The code is `domain_invariant`.
- Idempotency fingerprints must be canonical JSON within 4096 characters. `study:read` is not a persisted command. A second row with the same tenant and key throws on the primary key.
- `tests/integration/m010-3-restore-preservation.test.ts` restores every one of those fixtures. Destination bytes and corrupted source bytes stay. No recovery sidecar remains.
- OS-process trials in `tests/integration/m010-3-reader-writer-contention.test.ts` use a ready file and stdin, not a sleep. Each scenario ran 10 rounds. Every round reached the barrier. Child exit codes were 0 and signals were null. The final file passed `validateSqliteDatabase`, foreign-key check, and had no recovery sidecar. Each copy is put into WAL mode before the children open it. A reader held on a delete-mode backup blocked a writer that was changing the journal mode. That was a test hang, not a second business commit.
- Eight readers held a snapshot across one writer. Four readers held a snapshot across four site registrations. Eight readers held a snapshot across two site registrations. The held snapshots did not change. A fresh process saw the committed rows.
- One held reader plus eight evidence reviewers: one accept, six conflicts, one denial. Eight rejects of one version: one reject and seven conflicts. Eight activations: one activation, six conflicts, one denial. The evidence version moved by one. The site version moved by one. One activation row was stored.
- Eight creates with one key: one applied and seven duplicates. The same key in two tenants: two studies.
- A second process did not see a study inserted by a transaction that had not committed. After rollback the count was still one.
- Audit append failure and audit link failure roll the study back. An unauthorized replay does not return the study. `failCommit: "after"` rejects with `sqlite_commit_acknowledged` and the later replay is `duplicate`. `tests/integration/m010-3-audit-idempotency.test.ts`.

## Not shown

- `sqlite_commit_unknown`, the branch taken when `isTransaction` is neither true nor false after `COMMIT` throws, was not injected.
- The path-identity race in ADR-0025 is unchanged. No file-descriptor open was added.
- The lock read and `unlink` are still separate calls. See ADR-0024.
- A plan with no obligation rows still passes snapshot validation. The JSON loader rejects an empty list. The schema does not require a row, so this milestone did not add that rule.
- Idempotency does not foreign-key to the entity, so a grammatically valid tenant on that row is not compared with the entity's tenant.
- Audit command ids are synthetic tokens. A legal token that is not `cmd_` plus 12 characters was not separated from the hash check.
- A rewritten audit event and hash still verifies.
- Power loss was not run. Symlink refusal was not re-run on this Windows token.
- Memory was not sampled. Round wall times, including process start, are in [the benchmark note](../benchmarks/m010-3-multiprocess-benchmarks.md). They are not capacity numbers. p99 is not reported for 10 samples.

## Linux CI

Those Windows round timings were not repeated as a separate Linux log. The suite, including the 10-round process tests, passed on Linux in both checks for commit `340b6252c58d2182a1aaf67f182b796c8477f4ae`:

- https://github.com/mahitss/TrialRelay/actions/runs/49074627835 (1m52s)
- https://github.com/mahitss/TrialRelay/actions/runs/49074634310 (1m41s)

M002.1 remains partial. M002.2 remains blocked.
