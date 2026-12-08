# M003.1 — Security and consistency hardening

Status: Implemented locally. Not merged by the implementation agent. Not deployed. Not verified on Forge.

Base: `main` at `5ce0ddf8c540e59176dff6edd2223f9e6498221e` (M003, pull request #11).

## What M003 did not do

M003 could return a previous entity after an idempotency-key lookup and before the current caller was authorized. The audit timestamp was fixed, and an invalid audit event was skipped. JSON was cast from `JSON.parse` without a schema check. This milestone adds those controls. It does not rewrite M003's history to claim they were already there.

## Authorization before replay

Every mutating command validates the key shape, authorizes the trusted context, resolves the target inside the trusted tenant, and only then compares the idempotency record. A denied caller does not receive the previous entity. A target on another site is `not_found`, the same code as a missing target.

`createLocalTestExecutionContext` remains a fixture. It is not authentication.

## Idempotency

See ADR-0008. Same tenant, actor, command, and fingerprint returns a duplicate. Any other reuse of that key in the tenant is `idempotency_key_reused`. Another tenant can use the same key for its own command.

## Audit

The service clock supplies the timestamp. `systemClock` uses the process clock and is not a Forge clock. If the audit event is rejected, the transaction throws and rolls back the business write and the idempotency record. Append-only arrays are not a hash chain.

## JSON adapter

A missing file may start empty. An existing empty, malformed, wrongly shaped, or unsupported-version file throws and is not replaced with an empty database. Writes use a unique temporary file and `rename`. A failed write restores the in-memory snapshot. This is not fsync, not multi-process locking, and not Forge KVS or SQL. ADR-0004 stays deferred.

## Relationships

A site, protocol, amendment, plan, task, evidence item, and activation must belong to the same tenant and the matching study or site. Duplicate obligation codes are rejected. An approved plan, or a plan that already has tasks, is not rewritten. Task generation keeps existing task ids. Activation re-evaluates readiness in the transaction. A decline does not activate the site. The activation record, not site status, says whether a specific amendment was activated.

## Still unverified

No Forge app is registered. No live resolver, storage, or login check was run for this milestone. Single-process concurrency is the only isolation that was tested.
