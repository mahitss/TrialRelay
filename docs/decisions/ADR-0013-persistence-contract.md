# ADR-0013: Persistence contract

- Status: Accepted as a contract. No production adapter is selected.
- Date: 2026-12-11

## Context

The local database commits one file on a promise queue. Callers need a name for committed, not committed, committed with cleanup, and unknown.

## Options

Keep throwing undifferentiated errors. Or name the four dispositions without adding a database-specific API.

## Decision

`CommitDisposition` names the four outcomes. `transact` still returns the business result or throws. Callers classify the throw. The existing `OperationalDatabase` surface stays.

## Consequences

An HTTP timeout is not mapped to "not committed". A future adapter must preserve the idempotency retry rule. Rejected alternative: inventing SQL transaction methods before a store is proven.
