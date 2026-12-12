# ADR-0015: No storage engine is selected

- Status: Accepted. Selection remains deferred.
- Date: 2026-12-11

## Context

M006 compared Forge KVS, Forge SQL, an external database, and the JSON adapter against the persistence requirements. Sources are in the storage option matrix. Nothing was executed on a Forge installation.

## Options

Select KVS because it documents transactions. Select SQL because it is relational. Select neither until a live experiment proves the missing guarantee.

## Decision

Select neither. KVS transactions do not document compare-and-set inside `transact.set`. SQL does not document a multi-statement transaction, and the migration guide still says transactions are unsupported. An external database is outside the ₹0 budget.

## Consequences

The next storage milestone needs a logged-in development site and one concurrent-write experiment, or a zero-cost transactional store that already exists. Rejected alternative: treating local conformance tests as Forge conformance.
