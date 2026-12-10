# Domain model

Status: M002.3 specification, updated for the local store. This is not a Forge data model. Participant-identifiable data is forbidden in every entity.

M003 stores study, site, protocol, amendment, plan, task, evidence, activation, and audit records in the local adapter. M004 reads those records through application queries. The table below still describes the domain vocabulary. A stored task does not have its own status; the evidence state is the operational view.

Labels:

- **Implemented** means a pure function or identifier grammar exists in `@trialrelay/domain`.
- **Specified** means the relationship is required later and is not stored.

## Entities

| Entity            | Purpose                                                          | Implemented today                                               |
| ----------------- | ---------------------------------------------------------------- | --------------------------------------------------------------- |
| Tenant            | Isolation boundary for one customer's operational data.          | Identifier `tnt_` and `assertSameTenant`.                       |
| Study             | A trial whose amendment work is coordinated.                     | Identifier `stdy_` only.                                        |
| Site              | A participating research site.                                   | Identifier `site_` only.                                        |
| Protocol version  | A protocol version the amendment refers to.                      | Identifier `ptcl_` only.                                        |
| Amendment         | A protocol change that creates site work.                        | Identifier `amnd_` only.                                        |
| Obligation        | One coded requirement on a plan, mandatory or not, with a state. | Input to `evaluateReadiness`. Not stored.                       |
| Site task         | Work generated for one site from an obligation.                  | Specified only.                                                 |
| Evidence item     | The status of one submission.                                    | `applyEvidenceOperation` and `evidenceSatisfiesObligation`.     |
| Review decision   | Accept or reject, separate from submit.                          | The `accept` and `reject` operations. No reviewer id is stored. |
| Readiness result  | `ready` or `not_ready` plus blockers.                            | `evaluateReadiness`.                                            |
| Activation ruling | Whether a human policy actor may activate or decline.            | `decideActivation`. Not authentication.                         |
| Audit event       | A record that a command was accepted or denied.                  | Specified only. Not a ledger.                                   |

## Common rules

Identifiers are `prefix_` plus 12 to 32 lowercase letters or digits. They must not encode names or medical record numbers.

Every future stored record carries the tenant id that the server derived. A client-supplied tenant id is not that value. Two records may be used together only when `assertSameTenant` succeeds.

Mutable versus immutable, once storage exists:

| Field            | Mutability                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| Identifier       | Immutable.                                                                                        |
| Tenant id        | Immutable.                                                                                        |
| Evidence state   | Mutable only through `applyEvidenceOperation`.                                                    |
| Obligation state | Mutable only by a later authorized command. `waived` does not clear a mandatory obligation today. |
| Readiness result | Derived. Not stored as an independently editable flag.                                            |
| Audit event      | Append-only at the application layer. Not implemented, and not claimed to be tamper-proof.        |

## Relationships

A study belongs to one tenant. A site participation belongs to one study and the same tenant. A protocol version belongs to one study. An amendment belongs to one protocol version. Obligations belong to one amendment. Site tasks belong to one obligation and one site. Evidence belongs to one site task. A review decision is a transition on one evidence item. Readiness is calculated from the obligation states for one site and one amendment. Activation reads that readiness result and does not write it.

Cross-site use of another site's evidence is a tenant-and-site check that is not implemented beyond the tenant equality function.

## What is deliberately absent

No sponsor-inside-a-tenant split, no persistence, no reviewer account id, no file body, and no hash. Those wait for a reviewed storage decision. ADR-0004 remains deferred.
