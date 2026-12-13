# Changelog

## Unreleased

### M010.3 — Semantic validation and process isolation

- Snapshot validation now uses the domain status lists, identifier parsers, and the operational idempotency predicate. Task version and plan status are included.
- Reader and writer trials run in separate OS processes with an explicit ready barrier. Ten rounds were recorded on this Windows machine.

### M010.2 — Semantic integrity and reader snapshots

- Snapshot validation records which stored values and links it rejects, and which version fields it does not check.
- A reader transaction in WAL mode keeps the snapshot it started with after another connection commits. A lock replaced after the token check is not unlinked.

### M010.1 — Lock ownership and contention

- An operation lock is deleted only when its random token is still the one this call wrote.
- Two backup processes, eight writers, a busy timeout, and a migration process exit are covered by tests.

### M010 — Snapshot and recovery assurance

- A main-file copy is not treated as a backup while WAL frames still hold a commit. The online backup API keeps that commit.
- Backup and restore take a destination lock. A process that exits leaves the lock, and the next open fails closed.
- A missing `schema_migrations.version` column is `malformed_schema`. Illegal stored values are `domain_invariant`.

### M009.2 — Read-only validation

- Database validation now opens with `immutable=1` and `readOnly: true`, so a missing path is not created.
- A missing column, a wrong declared type, a missing file, and a permission failure return codes instead of a raw SQLite exception.

### M009.1 — Recovery and shutdown integrity

- Restore and backup promotion now validate schema, foreign keys, and the audit chain on a staged file before replacing the previous one.
- An uncertain install or a leftover sidecar refuses the next open instead of creating an empty database.
- Graceful shutdown rejects new work and closes only after accepted work finishes. Emergency close still rolls back an open transaction.

### M009 — Self-hosted operational readiness

- Specified server-verified OpenID Connect as the future human login and left the issuer unimplemented.
- Recorded a NO-GO for choosing a stable SQLite driver. The experimental `node:sqlite` backup API now copies a consistent file and refuses a corrupt restore.
- Corrected Forge identity sources and replaced the retired pricing URL with the November 2026 allowances.

### M008 — Runtime feasibility

- Compared Forge, a Node server, a self-hosted process, and the local demo. No production platform is selected.
- Recorded that a durable SQLite file is outside Forge's published disk rules. Whether `node:sqlite` loads there was not tested.
- Set the SQLite busy timeout before switching the journal to WAL so a second process can wait instead of failing at open.

### M007.1 — SQLite integrity remediation

- A failed SQLite `COMMIT` now rolls back only while the driver still reports an open transaction. A failed rollback disables the connection.
- Schema version 2 rejects cross-tenant and cross-study links with composite foreign keys.

### M007 — SQLite transactional spike

- Added a local SQLite `OperationalDatabase` using Node's bundled SQLite. Memory and JSON adapters stay.
- Cross-process tests cover same-version review, activation, site codes, and idempotency. The driver API is experimental, so SQLite is not a production selection.

### M006 — Platform readiness

- Documented persistence requirements and compared Forge KVS, Forge SQL, an external database, and the JSON adapter. No engine is selected.
- Added a read-only migration assessment, a demo context provider that refuses other modes, and conformance tests for the memory and JSON adapters.

### M005 — Runtime security and operational integrity

- Replaced the per-request demo fixture header with an HttpOnly session cookie, CSRF token, and loopback origin check.
- Bounded request size and classified errors without returning exception text. Demo reset now commits through the existing file protocol and clears sessions.

### M004 — Operational command center

- Added a local synthetic command center that calls the operational service for study, site, evidence, readiness, activation, and audit views.
- Demo fixtures are a server-owned catalog. Request bodies cannot set actor, tenant, or permissions. The server does not start unless demo mode is enabled.
- Resubmitted evidence clears the previous reviewer and rejection reason so a non-rejected record stays valid. The rejection remains in the audit history.

### M003.7 — Unified recovery

- Startup no longer deletes an invalid temporary file when the destination has no commit marker. Invalid, unreadable, and differing candidates stay on disk and the open blocks.
- New commit markers are `v1:<destination digest>:<previous digest>`. A 64-character marker from M003.4 through M003.6 still matches the destination, but it cannot authorize deleting a holding file. An unknown version is malformed.

### M003.6 — Recovery cleanup

- A matching commit marker no longer deletes an invalid, unreadable, or differing candidate. Cleanup removes only an identical temporary file, an identical restore file, and a valid holding file that the replacement protocol parked.
- The commit marker is removed only after that allowlist cleanup succeeds. If marker removal fails, startup still loads the committed destination.
- Backup restoration treats any temporary file, including an invalid one, as a conflict and leaves both the previous destination and the backup in place.

### M003.5 — Recovery metadata

- A commit marker that is missing, malformed, mismatched, or left without a destination no longer selects a database. Differing candidates are not deleted just because a marker exists.
- `restoreFromBackup` installs the backup through the same temporary-file and commit protocol as an ordinary save. A failure before the commit marker preserves the previous destination and the backup.
- A failed directory listing is a blocked recovery, not an empty candidate list.

### M003.4 — Crash-state recovery

- The original file stays in `.holding` until the installed destination has been read back and validated. A commit marker records that point. Cleanup of the old copy happens only after that marker is written.
- If cleanup fails, the command does not return `applied`, but the new bytes stay authoritative. The next open removes the leftover only when the marker matches the destination.
- Recovery refuses to choose among valid copies that disagree. A backup is restored only by `restoreFromBackup`.

### M003.3 — Persistence integrity

- Migration steps are planned before they run. The plan rejects backward edges, duplicate transitions, gaps, cycles, overshoot, and unused entries. No historical migration is registered.
- JSON replacement writes a temporary file, validates it, and on Windows parks the original before rename because rename does not replace an existing file. A failed step restores the original. A backup is not overwritten.
- Audit events carry a local SHA-256 chain computed inside the transaction. It detects edits relative to the genesis hash. It is not tamper-proof if the whole file is rewritten.

### M003.2 — Integrity guard

- The JSON loader now validates every persisted record, identifier, relationship, natural key, and sequence. A corrupt file is rejected and left in place.
- Public commands reject malformed requests before a transaction starts. Client fields cannot set tenant, actor, or permissions.
- Mutating commands share one execution path that writes the idempotency record only after a successful result, in the same transaction as the audit event.
- Schema version 1 is the only supported file version. The migration function exists for a future version and does not overwrite the original when it fails.

### M003.1 — Security and consistency hardening

- Mutating commands now authorize the caller before they consult an idempotency record. A denied replay does not return the previous entity.
- An idempotency key is scoped to the tenant, actor, command, and a canonical request fingerprint. A different command or payload conflicts with `idempotency_key_reused`.
- Audit timestamps come from an injected clock. An audit event that cannot be built aborts the transaction, including the business write and the idempotency record.
- The JSON adapter rejects an existing file that is empty, malformed, or the wrong schema. A missing file may start empty. The adapter does not claim fsync or multi-process durability.

### M003 — Operational core

- Added a local command service that runs a synthetic study-to-activation workflow with tenant and site checks, idempotency, version conflicts, and audit events.
- Persistence is an in-process store with an optional JSON file. Forge storage is still deferred.

### M002.5 — Security audit remediation

- Site-scoped permissions now fail closed when the site is missing.
- Unknown roles grant no permissions. Audit timestamps must be real UTC instants, and audit tenant and site ids use the domain identifier grammar.

### M002.4 — Authorization and evidence concurrency contracts

- Added a policy check for a server-supplied command context. The success result is `policy_allowed`, not authentication.
- Added a versioned evidence decision and an audit-event value. Neither one locks storage or builds a hash chain.

### M002.3 — Forge-independent architecture

- Documented the minimum domain model, evidence lifecycle, readiness invariants, and tenant boundary.
- `evidenceSatisfiesObligation` is true only for `accepted` evidence. `draft` and `under_review` were not added to the state machine.

### M002.2 — Development environment blocked

- `forge whoami` reported not logged in. `forge login` exited 1 because this session cannot show interactive prompts.
- No app was registered and no live resolver or packaging check was run.

### M002.1 — Forge live validation, partial

- Installed the Forge CLI from the public npm registry. Live login, lint, storage, and packaging were not run.
- Added a local diagnostic that ignores client identity fields and does not grant readiness. It is not a Forge invocation.
- Renamed the fixture result so passing preconditions are not described as human authorization or an applied effect.
- Merged that correction into the M002.1 branch. Live Forge validation is still not established.

### M002 — Forge feasibility

- Documented runtime, identity, tenant, storage, host, and cost findings from Atlassian documentation retrieved on 2026-12-07.
- Recorded local experiments for domain import and the non-deployable manifest. No app was registered.
- Deferred the host product and the storage engine.

### M001.1 — Review remediation

- Mandatory `waived` requirements block readiness until a server-validated waiver record exists. Client-supplied actor and waiver fields are ignored.
- CI runs on pull requests to `main`, pushes to `main`, and pushes to `feat/**`, `fix/**`, `docs/**`, and `chore/**` branches.

### M001 — Engineering foundation

- Added product, architecture, security, and milestone documentation.
- Recorded ADR-0001 (Forge-first modular monolith) and ADR-0002 (deterministic readiness and human-authorized activation).
- Added `@trialrelay/domain` with identifier, tenant, readiness, evidence, and activation policies.
- Added strict TypeScript, ESLint, Prettier, unit tests, a secret scan, and a least-privilege GitHub Actions workflow.
- Reserved `apps/forge-app` without registering a Forge app or declaring scopes.

No Forge deployment, persistence, or user interface is included.
