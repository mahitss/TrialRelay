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

The adapter must compare the expected version with the stored version and record the idempotency key in the same commit as the state change. This repository does not select that store. ADR-0004 remains deferred.

A unit test that calls the function twice with the same version shows both calls return `applied`. That result is evidence the function is deterministic. It is not evidence of database isolation.
