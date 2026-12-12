# ADR-0017: SQLite transactional adapter

- Status: Accepted as a local spike. Not selected as the production store.
- Date: 2026-12-12

## Context

M006 did not select Forge KVS or Forge SQL. A zero-cost transactional file database can be tested on this machine.

## Options

`better-sqlite3` 11.10.0 is a mature binding. Installing it required a native build script, and pnpm refused that script (`ERR_PNPM_IGNORED_BUILDS`). Enabling build scripts was not justified for this spike.

Node.js 24.11.0 ships SQLite 3.50.4 as `node:sqlite`. The runtime prints `ExperimentalWarning` and says the API might change. The SQL engine itself is SQLite, not a mock.

## Decision

The infrastructure package opens `node:sqlite` behind `OperationalDatabase`. Memory and JSON adapters stay. The domain and application packages do not import the driver. SQLite is a local transactional adapter for experiments. It is not the Forge store and not a production selection. M007.1 records commit and rollback outcomes explicitly and moves tenant matching into composite foreign keys. See ADR-0018.

## Consequences

Transactions, locks, and unique constraints in these tests are SQLite's. The JavaScript API is experimental, so a later Node release can break the import. A file owner can still rewrite the database and the audit chain. No independent checkpoint is included.
