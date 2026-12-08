# Local persistence format

Status: M003.2. This describes the JSON adapter. It is not Forge storage and not a crash-durable database.

## Envelope

```json
{ "schemaVersion": 1, "validatorVersion": 1, "state": {} }
```

Schema version 1 is the only supported version. Validator version 1 is the deep record check. A missing file may start empty. An existing file that fails parsing or validation throws, and the adapter does not replace it with an empty database.

`operationalMigrations` is empty. No earlier schema was migrated. `migrateOperationalFile` is the future path: read the original, apply ordered migrations, validate the result, write a `.bak` copy, then rename a temporary file into place. If validation or a migration throws, the original file is not replaced. The `.bak` file is a copy, not an fsync guarantee.

## State checks

Every study, site, protocol, amendment, plan, task, evidence item, activation, audit event, and idempotency record is rebuilt from its fields. Identifiers use the domain grammar in `packages/domain/src/identifiers.ts`. Sequences must be non-negative safe integers and at least as high as the numeric identifiers already stored, so the next generated id cannot collide.

Relationships require matching tenant and study or site ownership. Duplicate ids and the domain natural keys are rejected. Audit rows keep historical actor and target tokens even if the business record is no longer the current lifecycle state. They still need valid identifier formats.

## Limits and timing

`OPERATIONAL_LIMITS` caps each collection. Indexed maps are used for uniqueness and references. A deterministic check of 10, 100, and 500 synthetic studies measured 0.2 ms, 0.6 ms, and 4.0 ms in one local Node 24 run (`validation_ms small=0.2 medium=0.6 maximum=4.0`). Those numbers are not a production throughput claim.

## Concurrency

One process runs one transaction at a time. Two processes must not share the file. `rename` does not claim crash durability.
