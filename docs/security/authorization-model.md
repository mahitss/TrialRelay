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

`evidence:accept`, `evidence:reject`, and `site:activate` are refused for `ai` and `system` even if those permissions are present on the context. Other permissions still require the actor type to be recognized and the permission to be listed. `permissionsForRole` returns null for an unrecognized role. An unrecognized permission is `insufficient_permission`.

## What this does not do

It does not verify an Atlassian account, a Forge principal, or a session. A unit test that constructs a `TrustedCommandContext` is a fixture. ADR-0004 still defers where the context would be stored. ADR-0005 is unchanged: acceptance remains a separate evidence transition.
