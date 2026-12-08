# Evidence concurrency contract

Status: M002.4. `decideVersionedEvidenceCommand` tells a future storage adapter what outcome to commit. Two calls in one process do not lock anything.

## Inputs

The command carries the current state, the current version, the version the caller expected, the operation, an idempotency key, and the keys already recorded for that evidence item.

## Outcomes

| Condition                                                        | Outcome                                                                    |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------- |
| The idempotency key was already recorded                         | `duplicate`. State and version stay as given. This is not a second review. |
| Expected version differs from current version                    | `conflict`. No transition is calculated.                                   |
| Versions match and `applyEvidenceOperation` allows the operation | `applied`. Version becomes current + 1.                                    |
| Versions match and the operation is illegal                      | `invalid_transition`. State and version stay as given.                     |

A rejected item can be submitted again. An accepted item cannot transition again. Those rules come from ADR-0005.

## Required adapter behavior

The local service compares the expected version inside the same transaction as the state change. A stale version returns `conflict` and does not write a second mutation or an idempotency record. The service key is separate from the `seenIdempotencyKeys` argument of this function: the service authorizes the caller before it treats a key as a duplicate. ADR-0004 remains deferred. Forge isolation is unverified.

A unit test that calls the function twice with the same version shows both calls return `applied`. That result is evidence the function is deterministic. It is not evidence of database isolation.
