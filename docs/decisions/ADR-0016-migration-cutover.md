# ADR-0016: Migration cutover

- Status: Accepted as a strategy. No cutover command exists.
- Date: 2026-12-11

## Context

Copying the demo JSON file into Forge would skip validation and would treat the local audit chain as independently trusted.

## Options

Ship a copy command. Or ship a read-only assessment and write the cutover steps down.

## Decision

`assessMigrationSource` validates state and the local chain and writes nothing. The cutover steps in `docs/architecture/migration-strategy.md` are not executable.

## Consequences

A valid assessment is not permission to migrate. Idempotency retention stays an open choice for the future cutover. Rejected alternative: a script that writes a destination path from the demo file.
