# Product requirements

Status: M001 baseline. These requirements describe the product. They are not a claim that the product has been built. The implementation column says what exists in this repository today.

Roles below are inferred from the operational workflow. They have not been validated with a user study.

## Users

| Role                   | Responsibility                                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| Study operations owner | Registers the study, participating sites, protocol versions, and amendments.                               |
| Obligation planner     | Reviews an amendment and records the obligation plan. This is a human decision.                            |
| Site contributor       | Submits evidence for that site's tasks.                                                                    |
| Evidence reviewer      | Accepts or rejects submitted evidence. This person is not acting as the contributor in the same operation. |
| Activation authority   | Decides whether a ready site is activated, or declines. This is a human decision.                          |
| Auditor                | Reads the execution history. Read-only.                                                                    |

One person may hold more than one role. The software still has to record which role authorized which action. A later milestone defines how Atlassian identities map onto these roles. That mapping is not designed here.

## Main workflow

1. Register a study.
2. Register participating sites for that study.
3. Record protocol versions.
4. Register an amendment against a protocol version.
5. A human reviews and records the obligation plan for the amendment.
6. Generate site-specific tasks from that plan.
7. A site contributor submits evidence. A reviewer separately accepts or rejects it.
8. Evaluate readiness deterministically from the plan and the accepted evidence.
9. An authorized human activates the site, or declines.
10. Retain an auditable history of the actions above.

Readiness is an input to the human decision. It is not the decision.

## Functional requirements

| ID    | Requirement                                                                                                                                                                                                                                                                                                            | M001 status                                                                                |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| FR-01 | Register a study under a tenant using an opaque study id.                                                                                                                                                                                                                                                              | Identifier grammar only. No persistence.                                                   |
| FR-02 | Register a participating site against a study.                                                                                                                                                                                                                                                                         | Identifier grammar only.                                                                   |
| FR-03 | Record protocol versions with opaque protocol ids.                                                                                                                                                                                                                                                                     | Identifier grammar only.                                                                   |
| FR-04 | Register an amendment against a protocol version.                                                                                                                                                                                                                                                                      | Identifier grammar only.                                                                   |
| FR-05 | A human records an obligation plan. The plan is a set of requirement codes, each marked mandatory or optional, with a state.                                                                                                                                                                                           | Input shape is defined. No planner UI or storage.                                          |
| FR-06 | Generate site-specific tasks from an accepted plan.                                                                                                                                                                                                                                                                    | Not implemented.                                                                           |
| FR-07 | Submit evidence and accept or reject it as separate operations. Acceptance is valid only after submission.                                                                                                                                                                                                             | Pure transition function. No storage or identity.                                          |
| FR-08 | Evaluate readiness deterministically. An empty plan is not ready. Mandatory unknown, mandatory unsatisfied, mandatory waived, and any unrecognized state block readiness. A mandatory waiver stays blocked until a separate server-validated waiver record exists. Optional explicit unknown or waived does not block. | Implemented as `evaluateReadiness`. Mandatory waivers fail closed. No waiver workflow yet. |
| FR-09 | An authorized human may activate a site only when readiness is `ready`. A human may decline without activating. AI and system actors cannot record the decision.                                                                                                                                                       | Implemented as `decideActivation`. Caller-supplied actor kind is not authentication.       |
| FR-10 | Retain an execution history that can be audited.                                                                                                                                                                                                                                                                       | Not implemented. Required before production use.                                           |
| FR-11 | Every stored record that is scoped to a customer carries a tenant id, and operations reject cross-tenant references.                                                                                                                                                                                                   | `assertSameTenant` only. No stored records.                                                |

Requirement keys are operational codes (`training`, `irb-waiver`). They are not free-text clinical notes. Evidence content is out of scope for the domain grammar in M001; a later design must keep that content free of participant-identifiable data.

## Non-functional requirements

| ID     | Requirement                                                                                             | M001 status                                                                                                                         |
| ------ | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| NFR-01 | Synthetic data only in the repository, tests, and fixtures.                                             | Policy. Tests use tokens such as `stdy_ab12cd34ef56`.                                                                               |
| NFR-02 | No API keys or tokens in git.                                                                           | Secret scan in CI. No `.env` files.                                                                                                 |
| NFR-03 | Server-side authorization for every mutation.                                                           | Architectural requirement. No mutation API exists.                                                                                  |
| NFR-04 | Tenant isolation is explicit in the data model, in addition to any platform partition.                  | Requirement plus `assertSameTenant`.                                                                                                |
| NFR-05 | Unknown mandatory readiness fails closed.                                                               | Implemented in the pure function.                                                                                                   |
| NFR-06 | AI output cannot satisfy a requirement, accept evidence, or activate a site.                            | Activation policy denies `ai`. Evidence acceptance has no AI actor parameter yet; the prohibition is a product rule for later APIs. |
| NFR-07 | External calls that fail, time out, or return an unknown result do not advance readiness or activation. | Rule only. No external integration exists. Retry counts and timeouts are not chosen.                                                |
| NFR-08 | Replayed or duplicate mutations do not apply a second effect when the first outcome is unknown.         | Rule only. No idempotency store.                                                                                                    |
| NFR-09 | Dependencies are pinned with a lockfile and installed reproducibly in CI.                               | `pnpm-lock.yaml` and `--frozen-lockfile`.                                                                                           |
| NFR-10 | CI permissions stay limited to reading repository contents unless a later job has a specific reason.    | Workflow sets `contents: read`.                                                                                                     |

## MVP acceptance criteria

The product MVP is accepted only when all of the following are true in a deployed Forge development environment, using synthetic data:

- A study, participating site, protocol version, and amendment can be registered and read back inside one tenant.
- A human can record an obligation plan, and a second operation generates site tasks from that plan.
- Evidence can be submitted and, separately, accepted or rejected. One request cannot do both.
- Readiness for the same stored plan is stable across repeated evaluations and blocks on unknown mandatory items.
- A human activation authority can activate a ready site and can decline. An AI principal cannot.
- An auditor can read the history of those actions.
- A record from tenant A cannot be read or updated with tenant B's context.

M001 does not meet the product MVP. M001 is complete only against the engineering checklist in the milestone directive, and only after the checks in that checklist have been run.

## Exclusions

- Clinical trial management, electronic trial master file, electronic data capture, quality management, and regulatory system-of-record features.
- Eligibility, safety, dosing, endpoint, ethics-approval, and regulatory-submission decisions.
- Storage or display of participant-identifiable information.
- Automatic site activation.
- AI acceptance of evidence or AI activation.
- Marketplace listing, billing, and production deployment.
- Claims of HIPAA, GDPR, GxP, or 21 CFR Part 11 conformance.
