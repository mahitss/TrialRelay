# Persistence requirements

Status: Required of a future production adapter. The local JSON and memory adapters meet only the rows marked as locally demonstrated. Checked against the repository on 2026-12-11.

A storage interface is not itself a transaction guarantee.

## Atomicity

One successful command commits, together:

- The business record change.
- The evidence or activation transition when the command has one.
- The entity version increment.
- The idempotency record, only when the outcome is `applied`.
- The audit event for that outcome.

A thrown audit or idempotency failure rolls the in-memory change back and does not return `applied`. The local JSON adapter writes that bundle through one file commit. A production adapter must provide the same bundle as one storage transaction. It must not depend on a process-local promise queue.

Commands that require this bundle: study create, site register, protocol register, amendment register, plan create, plan approve, task generate, evidence submit, evidence accept, evidence reject, activation, and activation decline. Readiness evaluation does not have to persist a new fact.

## Concurrency

Two commands that present the same expected version must not both apply. Two reviewers may accept different evidence on one site. A resubmit and a review of the same evidence conflict if the version moved. The same idempotency key with the same canonical payload returns the prior result to the same authorized actor. A different payload, actor, or command conflicts and does not return the prior entity. An unauthorized actor does not receive the prior entity.

Obligation-plan mutation after approval is not a silent overwrite. Reset must not run beside an in-flight mutation without a defined order. The local process orders them on one queue. A production adapter must enforce the version check in storage.

## Isolation

Every read and write is scoped by the tenant on the trusted context. Study, site, protocol, amendment, plan, task, evidence, activation, idempotency, and audit rows are tenant-owned. A site command also checks the site on the trusted context. UI filters are not isolation.

## Uniqueness

Identifiers are unique inside a tenant because the store rejects a second row with the same id during validation. Study codes are unique per tenant in application logic. Site codes are unique per study in application logic. Task identity is the site, amendment, and obligation code. One evidence row is stored per task. Idempotency keys are unique per tenant. Audit event ids are unique in the file. A production adapter should enforce the same natural keys as storage constraints, not only as application checks.

## Durability

After a successful response, the local JSON adapter has renamed a validated file into place. That is not power-loss durability, multi-process durability, or a managed database commit. A production success response means the storage service has acknowledged the transaction. A network timeout after that acknowledgement is an unknown outcome. The retry uses the idempotency key. It must not apply a second mutation, and it must not treat a timeout as proof that nothing committed.

## Audit

Events are ordered by timestamp and then event id. The actor id comes from the trusted context. The local SHA-256 chain detects edits relative to its stored genesis. An operator who rewrites the file and the chain can produce another valid history. That is not an immutable or independently checkpointed ledger. A production audit store needs an append position that the application cannot rewrite in the same operation that rewrites business state, or an external checkpoint. M006 does not claim that store exists.
