# Identity propagation

Checked again 2026-12-12. The trusted context still has to be built on the server. The browser does not get to set actor, tenant, or permissions.

## Forge context, corrected

These are different values:

| Value                              | Meaning                                                                                                                                                                                       |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Atlassian account id               | `accountId` on a Custom UI resolver, or `principal.accountId` on a product function. A user of the Atlassian site.                                                                            |
| `accountType`                      | `licensed`, `unlicensed`, `customer`, or `anonymous` on a resolver. Not a TrialRelay role.                                                                                                    |
| Cloud id                           | The Jira or Confluence site. Not a TrialRelay `tnt_` tenant.                                                                                                                                  |
| Installation                       | `installContext` and `installation.ari.installationId`. The app install. Not the product tenant.                                                                                              |
| `actorAccountId`                   | Present on admin impersonation, from the [function arguments](https://developer.atlassian.com/platform/forge/function-reference/arguments/) page updated 2026-11-26. It is not the principal. |
| TrialRelay tenant, study, and site | Rows this application owns. They are not in Forge context.                                                                                                                                    |

Sources disagree about how much of resolver context is safe:

- [App context security](https://developer.atlassian.com/platform/forge/app-context-security/), updated 2025-11-20: context parameters in each resolver function are guaranteed secure and valid for authorization. `getContext` from the browser bridge is not.
- [Forge resolver](https://developer.atlassian.com/platform/forge/runtime-reference/forge-resolver/), updated 2024-11-08: not all values in `context` are guaranteed secure, and it points at app context security.
- [Scheduled trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/scheduled-trigger/), updated 2026-06-17: no user context. The [scheduled trigger function](https://developer.atlassian.com/platform/forge/function-reference/scheduled-trigger/) documents `principal` as undefined and provides `installContext`.

Until those pages agree, a future Forge adapter may use resolver `accountId`, `accountType`, `installContext`, installation id, and `cloudId` only as Atlassian identities, and only from the resolver argument. It must not authorize from `getContext`, from the invoke payload, or from `extension`. Whether `extension` is covered by the 2025 guarantee is **UNVERIFIED**. A missing principal on a schedule stays non-human.

## Comparison

| Field                | Forge resolver                                                                    | Node or self-hosted service                                     | Local demo                                           |
| -------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------- |
| Actor id             | Atlassian `accountId` when a user invoked the resolver. Missing on a schedule.    | Not implemented. An OIDC subject would be mapped on the server. | Catalog actor id for the session fixture.            |
| Actor type           | Not a TrialRelay `human` / `ai` / `system` field. A missing user stays non-human. | Not implemented.                                                | Fixture type. AI and system fixtures stay non-human. |
| Product tenant       | Not `cloudId` and not the installation id.                                        | Not implemented.                                                | `tnt_demotenant01` from the server.                  |
| Study and site scope | Not in resolver context. Loaded from TrialRelay rows after the tenant is known.   | Same.                                                           | Site-bound fixtures only.                            |
| Permissions          | Not copied from the payload.                                                      | Not implemented.                                                | `permissionsForRole` on the server.                  |
| Correlation id       | Generated on the server.                                                          | Generated on the server.                                        | Generated per HTTP request.                          |

No topology has a production authenticator.
