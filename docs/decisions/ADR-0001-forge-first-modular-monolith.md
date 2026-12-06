# ADR-0001: Forge-first modular monolith

- Status: Accepted for M001 implementation. Pending Principal Architect review of the milestone.
- Date: 2026-12-06

## Context

TrialRelay is an Atlassian Forge application for operational coordination of protocol amendments. The repository started empty. The Forge CLI was not installed, and no app id had been assigned. The milestone asks for a foundation, not a distributed system and not a finished product.

## Decision

Use one repository and one future Forge app.

- Domain rules ship as `@trialrelay/domain`, a pure TypeScript package with no Forge SDK and no I/O.
- `apps/forge-app` is reserved for the app. M001 does not register it, does not add `@forge/*` dependencies, and does not commit an `app.id`.
- Do not create `packages/workflow`, `packages/evidence`, or `packages/shared` until a concrete module needs them. Evidence transitions and activation policy fit in the domain package today.
- Package the workspace with pnpm 12.18.0 and commit `pnpm-lock.yaml`.

The app, once registered, should be a modular monolith: UI, resolvers, and storage adapters in the Forge app, calling the domain package for policy.

## Alternatives considered

| Alternative                                       | Why it was not selected                                                                                                                                        |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Microservices per workflow stage                  | No independent scaling evidence, and Forge apps are already isolated functions. Extra services would add failure modes before there is a product.              |
| Domain code only inside the Forge app             | The policy could not be tested without the Forge runtime and CLI, which are not available. A pure package keeps the rules executable under `node:test`.        |
| Register the app immediately with `forge create`  | The CLI is not installed, and registration needs an Atlassian developer account. Inventing an app id would be a false integration.                             |
| Scaffold empty packages to match a target diagram | Empty packages imply boundaries that have no code and no owner.                                                                                                |
| npm workspaces                                    | npm 11 is installed. pnpm was already the workspace tool on the machine and matches the lockfile workflow. This is a tooling choice, not a product constraint. |

## Consequences

- Later milestones add Forge modules in `apps/forge-app` and depend on `@trialrelay/domain`.
- A package is split out only when two callers need the same code or a dependency boundary is required.
- CI can typecheck, lint, test, and build without Atlassian credentials.

## Unverified assumptions

- Forge can bundle a workspace package such as `@trialrelay/domain` into one app without a separate service. Packaging behavior was not executed.
- One Forge app is enough for the host product we eventually choose. The host product (Jira, Confluence, or another Atlassian app) is not selected.
- Node.js 24 in CI matches Forge `nodejs24.x` closely enough for this library. The Forge CLI has not compiled this package.
