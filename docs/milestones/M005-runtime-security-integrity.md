# M005 — Runtime security, identity boundary, and operational integrity

Status: In progress on `feat/m005-runtime-security-integrity`. Not merged. Not deployed. Not Forge-authenticated.

## Verified baseline

Fetched `origin/main` on 2026-12-11. `main` is `bf7ccbfe58a9f6268d11c4d136b2e9de310a217e`, the merge of pull request #19 (`Add the local operational command center`) at 2026-12-10T18:49:41Z. The known M004 merge SHA matches the repository.

Inspected code, not only the M004 report:

- `apps/command-center` serves static files and calls `OperationalService`.
- Each request reads `X-Demo-Fixture` and maps it to the server catalog. A missing header becomes `operator`.
- `POST /api/demo/reset` calls `unlinkSync` on the configured file and reseeds.
- Request bodies are buffered with no size limit.
- Any thrown error becomes `persistence_failure`.
- `TransactionalDatabase.transact` already runs a single-process promise chain. That is not multi-process isolation.
- M003.7 recovery still blocks startup on ambiguous candidates and does not replace a corrupt file with an empty store.
- ADR-0009 says the browser sends a fixture name. That matches the code.

No divergence was found between the M004 report and this baseline. M002.1 remains partial. M002.2 remains blocked.

## Implementation

Demo actors are server sessions. Mutations require the loopback origin and a CSRF token. Reset commits a fresh seed through the existing file protocol and clears sessions. The database queue remains single-process.

Local commands on this branch: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test` (102 passed, 0 failed), `pnpm secrets:check`, and `pnpm build`. A 40-request concurrent portfolio sample on Node `v24.11.0`, Windows, measured p50 667.14 ms and p95 671.27 ms with 40 successes and 0 rejections. That sample is not production capacity. The requests share one file-backed queue.

CI for this pull request is recorded after the run exists.
