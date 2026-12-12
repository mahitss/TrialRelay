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

`tests/integration/m010-1-locks-and-contention.test.ts`.
