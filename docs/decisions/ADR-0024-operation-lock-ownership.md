# ADR-0024: Operation lock ownership

- Status: Accepted for the local experimental adapter.
- Date: 2026-12-13

## Context

M010 removed `.tr-operation` by path. A lock replaced by another writer would be deleted when the first operation finished.

## Decision

The lock body includes a random token. Release deletes the file only when that token is still the first line after the version marker. Anything else is preserved. There is no automatic stale-lock cleanup.

## Consequences

A crashed process leaves the destination closed to open, backup, and restore until a person identifies the lock and the other sidecars. `lock_not_owned` is not a successful backup or restore.

## Evidence

`tests/integration/m010-1-locks-and-contention.test.ts`. The second read is covered by `tests/integration/m010-2-lock-release-races.test.ts`.

## M010.3 review

Date: 2026-12-13.

`node:fs` still has no call that deletes a file only when its bytes match a token. `unlink` on Windows and Linux removes the name. The second read remains. The read and the unlink are not one atomic operation. A replacement after the second read can be deleted. That window is not closed. The decision is unchanged: do not delete a lock when the read does not match, and do not delete locks by age or pid.
