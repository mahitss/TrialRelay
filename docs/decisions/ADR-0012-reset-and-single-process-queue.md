# ADR-0012: Demo reset and the single-process queue

- Status: Accepted for the local JSON adapter.
- Date: 2026-12-11

## Context

M004 reset deleted the demo file with `unlinkSync` and then opened a new store. The database already runs transactions on one promise chain. That chain is not a lock across processes.

## Decision

Reset is allowed only for the operator fixture, only for the startup path whose file name is `synthetic-demo.json`, and only when that path is not a symlink. The new seed is built in memory and installed with `replaceAll`, which waits on the same queue and writes through `commitOperationalFile`. A pre-commit failure keeps the previous state. `PersistenceCommittedError` means the new bytes committed and cleanup failed. Sessions are cleared only after that outcome is known. An unknown reset error blocks later writes with `recovery_required`.

## Consequences

Single-process serialization is not multi-process isolation. Two commands with the same expected version cannot both apply inside one process. Reset does not accept a path or a tenant from the browser.
