# TrialRelay

TrialRelay coordinates the operational work of applying a clinical-trial protocol amendment across participating research sites. A site becomes ready for activation only after a deterministic check of human-reviewed obligations and evidence. A person authorizes activation. The software does not.

TrialRelay is an Atlassian Forge application under construction. Milestone M001 establishes the repository, the documentation, the verification pipeline, and a small pure domain package. It does not ship a usable product workflow.

## Problem

Protocol amendments create a burst of site-level work: obligations have to be planned, tasks have to be carried out, and evidence has to be reviewed before a site should be treated as ready. That work is easy to scatter across tickets, mail, and spreadsheets, and it is easy for a status field to move forward while a mandatory item is still unknown.

TrialRelay exists to keep that coordination explicit: what changed, what each site must do, what evidence was submitted, what a reviewer accepted, and which person authorized activation.

## Product boundaries

TrialRelay records operational coordination and the history of those actions.

It is a coordination record for study registration, site registration, protocol versions, amendments, obligation plans, site tasks, evidence review, readiness, and activation decisions.

The following products and decisions stay outside TrialRelay:

- Clinical trial management, electronic trial master file, electronic data capture, quality management, and regulatory systems of record.
- Clinical, ethics, medical, and regulatory decisions.
- Patient-level or participant-identifiable data. Use synthetic operational data only.
- Compliance claims. This repository does not assert HIPAA, GDPR, GxP, or 21 CFR Part 11 conformity.

A distribution license has not been selected. Packages are marked `UNLICENSED`.

## Architecture

TrialRelay is a modular monolith in one repository. Domain rules live in `packages/domain` and do not import the Forge SDK, the UI, or the filesystem. Application commands live in `packages/application`. The local JSON adapter lives in `packages/infrastructure`. A local synthetic command center lives in `apps/command-center`. The Forge app directory stays unregistered.

```text
trialrelay/
├── apps/forge-app/          # reserved; app not registered
├── packages/domain/         # pure identifiers, readiness, evidence, activation
├── docs/                    # product, architecture, security, decisions, milestones
├── tests/unit/              # toolchain and domain tests
├── scripts/check-secrets.mjs
└── .github/workflows/ci.yml
```

`packages/workflow`, `packages/evidence`, and `packages/shared` are not created. There is not yet a second implementation that needs those packages. Evidence and activation rules currently fit in the domain package. See [ADR-0001](docs/decisions/ADR-0001-forge-first-modular-monolith.md) and [ADR-0002](docs/decisions/ADR-0002-deterministic-readiness-and-human-authorized-activation.md).

## Technology stack

| Choice                                                  | Role                                                                                      |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| TypeScript 6.0.3, strict compiler options               | Domain code and tests. typescript-eslint 8.74 requires a TypeScript version below 6.1.    |
| Node.js 24                                              | Local runtime and CI. Aligns with the Forge `nodejs24.x` runtime documented by Atlassian. |
| pnpm 12.18.0                                            | Workspace install. The lockfile is the reproducible install record.                       |
| ESLint with typescript-eslint strict type-checked rules | Static checks                                                                             |
| Prettier                                                | Formatting                                                                                |
| `node:test`                                             | Unit tests, executed by Node's type stripping                                             |
| GitHub Actions                                          | Install, format, lint, typecheck, test, secret scan, build                                |
| Atlassian Forge                                         | Intended host platform. Not registered in M001.                                           |

pnpm is the package manager because the implementation environment already has pnpm 12.18.0 and a single lockfile can pin the workspace. npm is available and was not selected.

Forge CLI was not available during M001, so feasibility is documented rather than deployed. Details and unverified assumptions are in the [architecture overview](docs/architecture/overview.md).

## Development

Requirements: Node.js 24 or newer, and pnpm 12.18.0 (`packageManager` in `package.json`).

```bash
pnpm install
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm secrets:check
pnpm build
```

The local command center is a separate process and is not part of those checks beyond its tests:

```bash
$env:TRIALRELAY_DEMO="local"
pnpm command-center
```

It listens on `127.0.0.1:4317` and writes only `.data/synthetic-demo.json`. That directory is gitignored. The process refuses to start unless `TRIALRELAY_DEMO` is `local`.

`pnpm format` writes Prettier changes. Build output goes to `dist/` and is gitignored.

Do not put API tokens, Forge credentials, or real study data in the worktree.

## Testing

Unit tests cover identifier validation, tenant mismatch, readiness including unknown and waived mandatory requirements, activation rulings, evidence transitions, the Node.js major version, and the absence of Forge or I/O imports in the domain sources.

Integration and acceptance suites start when there is a registered app and a workflow to exercise. See [tests/README.md](tests/README.md).

## Current implementation status

M010.3 rechecks task versions, plan status, identifier grammar, and idempotency fingerprints on a snapshot, and runs reader/writer trials in separate OS processes. See [docs/milestones/M010-3-semantic-validation-isolation.md](docs/milestones/M010-3-semantic-validation-isolation.md).

M010.2 checks stored study, site, evidence, and activation values on a snapshot, and records the WAL reader snapshot that stays stable across another connection's commit. It is merged as pull request #30. See [docs/milestones/M010-2-semantic-integrity-snapshot-assurance.md](docs/milestones/M010-2-semantic-integrity-snapshot-assurance.md).

M010.1 deletes an operation lock only when its random token still matches, and tests two backup processes plus eight writers. It is merged as pull request #29. See [docs/milestones/M010-1-concurrency-recovery-qualification.md](docs/milestones/M010-1-concurrency-recovery-qualification.md).

M010 separates a live WAL database from a finished backup and fails closed when a backup or restore process exits mid-step. It is merged as pull request #28. See [docs/milestones/M010-snapshot-recovery-assurance.md](docs/milestones/M010-snapshot-recovery-assurance.md).

M009.2 opens SQLite validation read-only, so a check cannot create the file it inspects. It is merged as pull request #27. See [docs/milestones/M009-2-readonly-validation.md](docs/milestones/M009-2-readonly-validation.md). M009.1 is the local recovery and shutdown hardening on the experimental SQLite adapter. A restore must pass the application checks, and graceful shutdown does not close over accepted work. No production platform is selected. See [docs/milestones/M009-self-hosted-operational-readiness.md](docs/milestones/M009-self-hosted-operational-readiness.md).

M009 specifies a self-hosted authentication boundary and tests local SQLite backup and restart. It is merged as pull request #25. No issuer is configured, and the SQLite driver stays experimental. See [docs/milestones/M009-self-hosted-operational-readiness.md](docs/milestones/M009-self-hosted-operational-readiness.md).

M008 compares where that process could run. Forge is not a host for the SQLite file under current platform rules, and no production platform is selected. See [docs/milestones/M008-runtime-platform-feasibility.md](docs/milestones/M008-runtime-platform-feasibility.md).

M007 adds a local SQLite adapter for transaction experiments. Node marks `node:sqlite` experimental, and the JSON demo store remains. See [docs/milestones/M007-sqlite-transactional-spike.md](docs/milestones/M007-sqlite-transactional-spike.md).

M006 compares persistence options and does not select one. Forge SQL and Forge KVS remain unverified on a development site. See [docs/milestones/M006-platform-readiness.md](docs/milestones/M006-platform-readiness.md) and [docs/architecture/storage-option-matrix.md](docs/architecture/storage-option-matrix.md).

M004 adds a local synthetic command center. It is not Forge authentication. See [docs/milestones/M004-operational-command-center.md](docs/milestones/M004-operational-command-center.md).

M003.7 uses one candidate classifier for startup and backup restore. It is merged as pull request #18, commit `2a07e5be191b361733acb6285f9db6e46ef2724c`. See [docs/milestones/M003-7-unified-recovery.md](docs/milestones/M003-7-unified-recovery.md).

M003.6 keeps invalid recovery candidates when a commit marker matches the destination. It is merged as pull request #17, commit `980c8a5f81c9d47af9fd11426cd8b9a15d71ad91`. See [docs/milestones/M003-6-recovery-cleanup.md](docs/milestones/M003-6-recovery-cleanup.md).

M003.5 refuses to load a database when the commit marker is malformed, mismatched, or orphaned. It is merged as pull request #16, commit `06174e9be6014f017369b1ae5db013dbefedb067`. See [docs/milestones/M003-5-recovery-metadata.md](docs/milestones/M003-5-recovery-metadata.md).

M003.4 keeps the previous JSON file until the replacement has been read back and validated. It is merged as pull request #15, commit `c58e0cfbe057dc403d2e74eb55fadbc18a69d453`. See [docs/milestones/M003-4-crash-recovery.md](docs/milestones/M003-4-crash-recovery.md). This is not crash-proof storage.

M003.3 plans migrations before they run and checks a local SHA-256 audit chain. It is merged as pull request #14, commit `813eaabf09affaf38e7ef406143c67c9ba1ecd52`. See [docs/milestones/M003-3-persistence-integrity.md](docs/milestones/M003-3-persistence-integrity.md). The chain is not tamper-proof against someone who rewrites the whole file.

M003.2 checks persisted records and incoming requests before they become trusted state. It is merged as pull request #13, commit `2cb1ec2b8c470c7a8f22b8a849d3890dce67e8ad`. See [docs/milestones/M003-2-integrity-guard.md](docs/milestones/M003-2-integrity-guard.md) and [docs/architecture/persistence-format.md](docs/architecture/persistence-format.md). M003.1 validated the outer JSON shape only.

M003.1 hardens that local core. Authorization runs before idempotency replay, keys are bound to the command and a canonical request fingerprint, audit timestamps come from an injected clock, and a corrupt JSON file is rejected instead of being treated as an empty database. See [docs/milestones/M003-1-security-consistency-hardening.md](docs/milestones/M003-1-security-consistency-hardening.md).

M003 adds a local operational core: commands, a transactional store, and a synthetic study-to-activation workflow. It is tested in this repository. It is not Forge-authenticated and not a production deployment. M003 looked up an idempotency key before authorizing the caller and used a fixed audit timestamp. Those gaps are closed in M003.1, not retroactively attributed to M003. See [docs/milestones/M003-operational-core.md](docs/milestones/M003-operational-core.md).

M002 is a Forge feasibility investigation. The recommendation and its limits are in [docs/milestones/M002-forge-feasibility.md](docs/milestones/M002-forge-feasibility.md).

M001 is the engineering foundation.

Implemented:

- Repository standards, documentation, threat model, and two architecture decision records.
- GitHub Actions CI with `contents: read`.
- `@trialrelay/domain` pure functions and unit tests.

Not implemented:

- Forge app registration, manifest modules, scopes, resolvers, or storage. M002.1 remains partial. M002.2 remains blocked.
- Forge persistence. The local adapter is a single-process memory or JSON file store. It is not Forge KVS or SQL, and it is not crash-proof.
- Production authentication. The command center uses a named local fixture catalog. `decideActivation` still trusts the actor kind it is given.
- Deployment.

Product requirements for the later MVP are in [docs/product/requirements.md](docs/product/requirements.md). Initial repository state is in [docs/milestones/M001-reconnaissance.md](docs/milestones/M001-reconnaissance.md).

## Security

Report vulnerabilities through [GitHub private vulnerability reporting](https://github.com/mahitss/TrialRelay/security/advisories/new). Read [SECURITY.md](SECURITY.md) and the [threat model](docs/security/threat-model.md) before adding integrations or mutation APIs.
