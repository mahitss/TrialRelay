# Authorization model

Status: M002.4 policy. `authorizeTrustedCommand` does not authenticate a person and does not call Forge.

## Trusted command context

The server is expected to build this value. The function checks its shape and compares it with the target. It never reads a client payload.

| Field                         | Rule                                                                                                                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Actor id                      | Synthetic token. A name is rejected.                                                                                                    |
| Actor type                    | `human`, `ai`, or `system`. Anything else is `invalid_actor`.                                                                           |
| Tenant id                     | Must match the target through `assertSameTenant`.                                                                                       |
| Site id                       | Required for site, evidence, and activation permissions. A missing site is `site_mismatch`. Tenant equality does not grant site access. |
| Permissions                   | Explicit capabilities. There is no administrator permission.                                                                            |
| Command id and correlation id | Synthetic tokens. They do not prove delivery or idempotency by themselves.                                                              |

A null context is `missing_trusted_context`. A successful result is `policy_allowed`. That word is not authentication.

## Permissions

| Role                   | Permissions                                         |
| ---------------------- | --------------------------------------------------- |
| `study_reader`         | `study:read`                                        |
| `study_operator`       | study, protocol, amendment, plan, and task commands |
| `site_registrar`       | `site:register`, `site:read`                        |
| `site_contributor`     | `site:read`, `evidence:submit`                      |
| `evidence_reviewer`    | `site:read`, `evidence:accept`, `evidence:reject`   |
| `activation_authority` | `site:read`, `site:activate`                        |

Every mutating permission is refused for `ai` and `system` even if it is listed on the context. `permissionsForRole` returns null for an unrecognized role. An unrecognized permission is `insufficient_permission`.

## Request boundary

M003.2 checks each public command's fields before opening a transaction. Unknown properties are rejected, including `tenantId`, `actorId`, `actorType`, and `permissions`. A malformed request returns `invalid_input` and does not write an audit row. `createLocalTestExecutionContext` remains the only local fixture and is not a public conversion of a client actor.

## Command order in the local service

M003.1 checks a mutating command in this order:

1. The idempotency key matches the token grammar.
2. The trusted context is authorized for the permission against its own tenant and site. This step does not load the previous result.
3. The target is loaded in the trusted tenant. A target in another site, or a missing target, is `not_found`.
4. The idempotency record is compared. Only the same actor, command, and request fingerprint returns the previous result.
5. Otherwise the mutation runs, and the business change, idempotency record, and audit event commit together.

A caller who lacks the permission receives `insufficient_permission` whether or not the key already exists. The response does not include the previous entity. If the persistence callback throws, the memory transaction rolls back and the command does not return `applied`, so the idempotency key is not consumed.

Every mutating permission is refused for `ai` and `system`. `createLocalTestExecutionContext` copies a fixture. It does not authenticate anyone.

## What this does not do

It does not verify an Atlassian account, a Forge principal, or a session. A unit test that constructs a `TrustedCommandContext` is a fixture. ADR-0004 still defers where the context would be stored. ADR-0005 is unchanged: acceptance remains a separate evidence transition.
