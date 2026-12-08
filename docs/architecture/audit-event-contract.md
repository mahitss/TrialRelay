# Audit event contract

Status: M002.4. Events are values. They are not a tamper-proof log.

## Required fields

`createAuditEvent` requires a synthetic event id, a tenant id that passes `parseTenantId`, an actor id, a command id, an operation, a target entity, a reason code, an outcome, and a caller-supplied UTC timestamp that is a real calendar instant. A site id, when present, must pass `parseSiteId`. The site id is null only when the command is not site-scoped. Previous and resulting versions are non-negative integers or null.

A missing or non-token actor id is rejected. The timestamp is not generated inside the function, so a test can replay the same input.

## Append-only application rule

`appendAuditEvent` returns a new array. It does not change the array it was given. Callers are required to keep prior events. Nothing in this package stops a later process from building a different array and calling it the log.

## Not claimed

No hash, signature, or chain is computed. Storage that could enforce append-only history has not been chosen.
