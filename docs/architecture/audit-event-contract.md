# Audit event contract

Status: M002.4. Events are values. They are not a tamper-proof log.

## Required fields

`createAuditEvent` requires a synthetic event id, tenant id, actor id, command id, operation, target entity, reason code, outcome, and a caller-supplied UTC timestamp. The site id is null only when the command is not site-scoped. Previous and resulting versions are non-negative integers or null.

A missing or non-token actor id is rejected. The timestamp is not generated inside the function, so a test can replay the same input.

## Append-only application rule

`appendAuditEvent` returns a new array. It does not change the array it was given. Callers are required to keep prior events. Nothing in this package stops a later process from building a different array and calling it the log.

## Not claimed

No hash, signature, or chain is computed. Storage that could enforce append-only history has not been chosen.
