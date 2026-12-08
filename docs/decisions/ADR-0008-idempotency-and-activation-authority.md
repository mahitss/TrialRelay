# ADR-0008: Idempotency contract and activation authority

- Status: Accepted for the local operational service.
- Date: 2026-12-08

## Context

M003 stored an idempotency key with a tenant id and an entity id. The service looked up that record before it authorized the current caller, and it could return the previous entity to someone who only knew the key. The same key also did not record which command or payload it belonged to.

Site activation writes both `site.status` and an `ActivationRecord`. A site can face more than one amendment. Treating `site.status === "activated"` as proof that every amendment is active would be wrong.

## Decision

An idempotency record belongs to one tenant and stores the actor, command type, canonical request fingerprint, result entity id, outcome, correlation id, and creation timestamp.

The fingerprint is canonical JSON. Object keys are sorted recursively. Array order is preserved. The fingerprint covers the command fields and does not include the idempotency key, credentials, or evidence content.

| Situation                                                      | Behavior                                      |
| -------------------------------------------------------------- | --------------------------------------------- |
| Same tenant, actor, command, and fingerprint                   | Authorized duplicate                          |
| Same tenant and key, different command or fingerprint or actor | `idempotency_key_reused`                      |
| Different tenant, same key                                     | Separate namespace                            |
| Stale expected version                                         | `conflict`, no second mutation                |
| Transaction rollback                                           | No idempotency record                         |
| Caller is not authorized                                       | Denied before any previous entity is returned |

`ActivationRecord` is the authority for one site and one amendment. `site.status` becomes `activated` only when an activate decision is committed. A decline does not set that status, and a later decline for another site or amendment does not reverse it. Readiness is evaluated again inside the activation transaction. A previous readiness response is not reused.

M003.2 loads an idempotency record only when its command type, canonical fingerprint, and entity reference match a record in the same tenant. The service writes that record in the same transaction as the audit event, and only after the command returns `applied`.

M003.3 keeps that write in the same transaction as the audit-chain link. A thrown persistence error rolls the memory transaction back, so a failed attempt does not consume the idempotency key and does not return `applied`.

## Consequences

Retries of the same authorized request stay deterministic. A reused key cannot smuggle a different command or payload. Cross-amendment activation has to be read from the activation records, not from site status alone. Forge storage still does not implement this contract.
