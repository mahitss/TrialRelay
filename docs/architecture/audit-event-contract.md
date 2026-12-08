# Audit event contract

Status: M002.4. Events are values. They are not a tamper-proof log.

## Required fields

`createAuditEvent` requires a synthetic event id, a tenant id that passes `parseTenantId`, an actor id, a command id, an operation, a target entity, a reason code, an outcome, and a caller-supplied UTC timestamp that is a real calendar instant. A site id, when present, must pass `parseSiteId`. The site id is null only when the command is not site-scoped. Previous and resulting versions are non-negative integers or null.

A missing or non-token actor id is rejected. The timestamp is not generated inside the function, so a test can replay the same input.

## Append-only application rule

`appendAuditEvent` returns a new array. It does not change the array it was given. Callers are required to keep prior events. Nothing in this package stops a later process from building a different array and calling it the log.

## Local service

The operational service takes a clock. Tests pass a fixed clock. `systemClock` formats the current UTC time to seconds. That clock is not Forge time.

If `createAuditEvent` rejects the event, the service throws. The transaction restores the previous state, so the business write and the idempotency record are not kept. Audit events do not contain request payloads, evidence bodies, or secrets.

History reads are ordered by timestamp and then event id. An application-level append is not cryptographic tamper protection.

A duplicate event id throws and rolls the transaction back. On load, an audit record must have valid identifier formats and a real UTC timestamp. It does not have to point at an entity that is still present. Actor and target tokens are historical identifiers. A later lifecycle change does not make an old audit row invalid.

## Local hash chain

Each append computes `SHA-256` over the canonical JSON of the event fields plus the previous hash. The genesis input is the label `trialrelay-audit-genesis-v1`. The service stores the link. Callers cannot pass a previous hash or a digest. Load checks order, links, and digests. A modified, missing, reordered, or relinked event fails validation.

This detects changes relative to that genesis. It does not stop someone who replaces the file and recomputes every link. It is not immutable, tamper-proof, non-repudiable, or independently authenticated. A valid chain also does not decide which of several files is the committed database.

Denied, conflict, duplicate, and invalid-transition outcomes are audited inside the transaction when the trusted context itself is valid. A request that fails field validation is rejected before that transaction, so it leaves no audit row.

## Not claimed

No hash, signature, or chain is computed. Storage that could enforce append-only history has not been chosen. M003 used a fixed timestamp and skipped an event `createAuditEvent` rejected. M003.1 does not.
