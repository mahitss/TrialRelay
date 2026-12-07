# Forge identity and tenant boundaries

Retrieved 2026-12-07. No resolver is implemented. Nothing here is a penetration test or a compliance claim.

## Trusted and untrusted inputs

| Input                             | Documentation                                                                                                                           | TrialRelay rule                                                                                                                    |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Custom UI resolver `context`      | App context security: context parameters in each resolver function are guaranteed secure and valid for authorization.                   | Candidate source for account id, installation, cloud id, and environment. Not yet observed live. `DOCUMENTED` / `UNVERIFIED` live. |
| Bridge `getContext`               | Same page: not secure, can be modified in the browser.                                                                                  | Do not authorize from it. `DOCUMENTED`                                                                                             |
| Resolver `payload`                | Passed through from the UI `invoke` call. Shared responsibility: do not rely on client-supplied data alone for identity or permissions. | Ignore `actor`, `role`, `tenantId`, `approvedBy`, waiver ids, and activation flags in the payload. `DOCUMENTED` rule.              |
| `decideActivation` actor argument | Local policy only.                                                                                                                      | Not authentication. `EXPERIMENTALLY_VERIFIED` by tests.                                                                            |
| Scheduled trigger `principal`     | Documented as undefined because no user is involved. Errors are not retried.                                                            | Cannot submit a human acceptance or activation. `DOCUMENTED`                                                                       |
| `actorAccountId`                  | Present on function context during admin impersonation.                                                                                 | `INFERRED` rule: refuse activation while this field is present. Not coded.                                                         |

UI Kit is named in the security page heading. The guarantee sentence is under the Custom UI resolver heading. Treating UI Kit context as equivalent is `UNVERIFIED`.

## Authorization flow to build later

1. Resolver reads identity only from the platform context.
2. If the principal or account id is missing, return denial. Do not consult the payload.
3. If the invocation is a scheduled trigger, refuse evidence acceptance and activation.
4. Load the caller's product permissions with the Atlassian API before any `asApp()` call. Shared responsibility requires that check. This repository has not called the API.
5. Map the account id to a TrialRelay role on the server. The map is data, not a client field.
6. Call `evaluateReadiness` and `decideActivation` with values the server computed. Pass `human` only after steps 1–5 succeed.
7. A waiver, when a workflow exists, is a stored record written by that same server path. The readiness function still does not accept a client waiver.

Missing identity and failed permission checks fail closed. That is an application rule, `INFERRED` from the documentation, not an observed Forge error.

## Tenant model

| Layer                 | What it isolates                                                                                                                  | Enough for TrialRelay?                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Forge installation    | KVS documentation: data is not readable across installations, environments, sites, or Atlassian apps. SQL limits are per install. | Enough only when one customer owns the installation. `DOCUMENTED` partition.                                |
| Application tenant id | A `tnt_` id checked by `assertSameTenant`.                                                                                        | Required when more than one sponsor can appear in one site. The id must be chosen on the server. `INFERRED` |
| Client `tenantId`     | Payload field.                                                                                                                    | Never the source of the tenant. `DOCUMENTED` client-data rule.                                              |

Proposed boundary: one Forge installation equals one TrialRelay tenant. Studies are records inside that tenant, not additional platform tenants. A later decision can split sponsors inside a site. Until then, cross-sponsor use of one site is out of scope.

Negative tests to run on a development app:

1. Write a record in installation A and read it with installation B. Expect denial or an empty result from the platform.
2. Send payload `tenantId` for tenant B while the server tenant is A. Expect `tenant_mismatch` and no write.
3. Repeat an activation command with the same idempotency key. Expect one effect. The key store does not exist yet.

## Threats

| Threat                           | Impact                          | Current protection                                                       | Missing                                           | Mitigation                                                           | Status                                               |
| -------------------------------- | ------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------- |
| Forged actor                     | Site activates without a person | Policy rejects `ai` and `system` only if the caller passes those strings | Resolver derives nothing                          | Context-derived actor. Deny when absent                              | `DOCUMENTED` risk. Control `UNVERIFIED`              |
| Forged tenant                    | Cross-sponsor read or write     | `assertSameTenant` if both ids are parsed                                | Nothing supplies the trusted id                   | Server-derived installation tenant                                   | `UNVERIFIED`                                         |
| Cross-tenant access              | Data leak                       | Documented install partition                                             | No second install was tested                      | Partition plus server tenant check                                   | Partition `DOCUMENTED`. Test `UNVERIFIED`            |
| Unauthorized evidence acceptance | Review skipped                  | Domain rejects accept from `absent`                                      | No stored transition, no reviewer id              | Separate resolver operations and a stored reviewer account id        | Policy `EXPERIMENTALLY_VERIFIED`. Store `UNVERIFIED` |
| Unauthorized activation          | Site marked active              | Policy requires `ready` and `human`                                      | Actor string is caller input                      | Steps in the flow above                                              | `UNVERIFIED`                                         |
| AI as reviewer                   | Model output accepts evidence   | No model is called. Keys reject prose                                    | A future prompt could be wired badly              | Do not map model output onto `accepted` or `activate`                | `INFERRED` design rule                               |
| Duplicate submission             | Double effect                   | None for writes                                                          | Idempotency store                                 | Store the command key with the effect                                | `UNVERIFIED`                                         |
| Replay                           | Same as duplicate               | None                                                                     | Same                                              | Same. Unknown outcome fails closed                                   | `UNVERIFIED`                                         |
| Concurrent transition            | Two accepts                     | None                                                                     | Compare-and-set not proven                        | One transaction or unique constraint, then test it                   | `UNVERIFIED`                                         |
| Audit rewrite                    | History changes                 | None                                                                     | Store is not a ledger                             | Application append plus a tested write constraint. Not cryptographic | `UNVERIFIED`                                         |
| Storage failure                  | Partial workflow                | Domain functions do not write                                            | Resolver does not exist                           | Fail the request. Do not mark ready                                  | `INFERRED`                                           |
| Broad scopes                     | Excess access                   | No scopes declared                                                       | Future manifest drift                             | Add a scope only with the call that needs it                         | `EXPERIMENTALLY_VERIFIED` for the current template   |
| Malicious external content       | Unexpected payload              | No external calls                                                        | Allowlists later                                  | Treat document text as data                                          | `INFERRED`                                           |
| Prompt injection                 | Instruction hidden in evidence  | No model                                                                 | Same as AI row                                    | Data, not instructions                                               | `INFERRED`                                           |
| Secret exposure                  | Token in git                    | Secret scan. No app token                                                | Scanner is pattern-based                          | Keep using Forge encrypted variables when an app exists              | Scan `EXPERIMENTALLY_VERIFIED`                       |
| Installation removal             | Data and schedule disappear     | Not designed                                                             | Uninstall behavior not read in detail             | Document export before uninstall in a later milestone                | `UNVERIFIED`                                         |
| Access revocation                | Former user still acts          | No session of our own                                                    | Must follow Atlassian account status on each call | Re-read context and product permission per mutation                  | `DOCUMENTED` duty, `UNVERIFIED` test                 |

## Roles

Jira project permissions are documented as app-defined and manageable by admins. They are not TrialRelay roles. Application roles (planner, reviewer, activation authority) stay in server-side data keyed by the Atlassian account id. Combining them means both the product permission and the application role must allow the action. Neither check exists in code.
