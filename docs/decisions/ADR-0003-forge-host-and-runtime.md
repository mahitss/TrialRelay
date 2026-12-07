# ADR-0003: Forge host and runtime

- Status: Proposed. Not accepted. Host product is deferred.
- Date: 2026-12-07

## Context

M001 chose a Forge-first modular monolith before a live app existed. M002 checked current Atlassian documentation and local packaging limits. No app was registered.

## Proposal

Keep Forge as the candidate platform and target the documented `nodejs24.x` runtime when an app is eventually created.

Do not select Jira, Confluence, Compass, or Bitbucket in this ADR. Module lists show that Jira is the closest task-and-permission surface. That fit is an inference, not a user-validated decision.

Do not add an `app.id`, a product module, or a scope in M002.

## Alternatives

| Alternative                | Why it is not accepted                                                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Leave Forge entirely       | The documented runtime, resolver context, and installation storage are enough to continue the investigation. They are not enough to declare the platform unsafe. |
| Lock Jira now              | No operations user has used a TrialRelay workflow in Jira. An issue panel is a UI slot, not the domain.                                                          |
| Build a standalone service | Out of scope, and it drops the Forge identity model this milestone was meant to test.                                                                            |

## Consequences

The next implementation needs a development installation before any mutation API. UI Kit authorization context remains unverified relative to the Custom UI sentence in the security page.

## Unverified

- Forge bundling of this pnpm workspace.
- Live resolver context.
- Cost of the Atlassian site used for development.
