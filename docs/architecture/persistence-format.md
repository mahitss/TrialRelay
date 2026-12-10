# Local persistence format

Status: M003.3. This describes the JSON adapter. It is not Forge storage and not a crash-durable database.

## Envelope

```json
{ "schemaVersion": 1, "validatorVersion": 1, "state": {} }
```

Schema version 1 is the only supported version. Validator version 1 is the deep record check. A missing file may start empty. An existing file that fails parsing or validation throws, and the adapter does not replace it with an empty database.

`operationalMigrations` is empty. No earlier schema was migrated. `planMigrations` accepts a chain only when every version is a positive safe integer, every edge moves forward, each version has one exit, and the walk from the source reaches the supported version without extra, missing, or overshooting steps. Sorting the array is not the plan.

`migrateOperationalFile` plans, runs the steps, deep-validates, serializes, and validates the serialized bytes before it writes. It writes `.bak` only when that path is absent. A failure leaves the original bytes.

Ordinary saves use the same temporary-file check. On Windows, Node's `rename` does not replace an existing file. The adapter therefore renames the original to `.holding`, renames the temporary file into place, reads that destination back, and validates it. Only then does it write a `.commit` marker containing the SHA-256 of those bytes. That marker is the commit point. `.holding` is deleted after the marker. If that deletion fails, the new file stays authoritative and the command throws `persistence_committed_cleanup_failed` instead of returning `applied`. The next open deletes `.holding` only when the marker matches the destination. A malformed, mismatched, or orphaned marker blocks startup and does not delete another candidate. A matching `v1` marker deletes a holding file only when its digest is the previous digest stored in the marker. A bare 64-character marker does not prove holding. An invalid temporary file blocks startup even when no marker is present. An invalid or unreadable temporary file, restore file, holding file, or backup stays on disk and startup blocks. The marker itself is removed only after that allowlist cleanup succeeds. If removing the marker fails, the destination is still loaded. A failed directory listing is `recovery_candidate_listing_failed`, not an empty directory. `restoreFromBackup` stages the backup through the same temporary file, validation, and commit marker as an ordinary save. It does not write the destination first. A valid chain does not decide which file is authoritative. There is no `fsync`.

## State checks

Every study, site, protocol, amendment, plan, task, evidence item, activation, audit event, and idempotency record is rebuilt from its fields. Identifiers use the domain grammar in `packages/domain/src/identifiers.ts`. Sequences must be non-negative safe integers and at least as high as the numeric identifiers already stored, so the next generated id cannot collide.

Relationships require matching tenant and study or site ownership. Duplicate ids and the domain natural keys are rejected. Audit rows keep historical actor and target tokens even if the business record is no longer the current lifecycle state. They still need valid identifier formats.

## Limits and timing

`OPERATIONAL_LIMITS` caps each collection. Indexed maps are used for uniqueness and references. A deterministic check of 10, 100, and 500 synthetic studies measured 0.2 ms, 0.6 ms, and 4.0 ms in one local Node 24 run (`validation_ms small=0.2 medium=0.6 maximum=4.0`). Those numbers are not a production throughput claim.

## Concurrency

One process runs one transaction at a time. Two processes must not share the file. The adapter does not call `fsync`. A crash can leave `.holding`, `.bak`, or a temporary file. Open fails closed when those copies disagree. Audit links are a local SHA-256 chain, documented in the audit event contract, and are not a substitute for durable storage.
