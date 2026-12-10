# Architecture

Status: M001 decisions, with the local operational path added through M004. This document separates decisions from platform behavior that was read in Atlassian documentation on 2026-12-06, and from assumptions that are not yet verified.

## Current local shape

```text
apps/command-center
        |  HTTP and static pages, synthetic demo fixtures only
        v
packages/application
        |  commands, queries, authorization checks
        v
packages/domain
        |  readiness, evidence, activation policy
        v
packages/infrastructure
        local JSON file, single process
```

The command center does not import the Forge SDK. The domain package still does not import the UI, Node filesystem APIs, or a database client. M005 keeps demo actors in a server session and serializes commands in one process. M002.1 remains partial and M002.2 remains blocked. See [ADR-0009](../decisions/ADR-0009-local-command-center.md) and [ADR-0010](../decisions/ADR-0010-synthetic-demo-sessions.md).

## System boundaries

```text
Atlassian site (future host product, not selected)
        |
        |  Forge UI and resolvers, not built
        v
apps/forge-app
        |
        |  calls pure policies
        v
packages/domain
        |
        |  future persistence adapter, not built
        v
Forge hosted storage or another store, not selected
```

Inside the boundary today: TypeScript domain policies, documentation, and CI.

Outside the boundary: Atlassian products, Forge deployment, identity, storage, and any sponsor or site system. No remote is declared. No external API client is implemented.

TrialRelay does not become the system of record for the trial, the protocol document, or the regulatory file. It coordinates operational status and stores the history of its own actions once persistence exists.

## Domain concepts

| Concept           | Meaning in M001                                                                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tenant            | The isolation key for a customer's data. Prefix `tnt_`. Required on future records.                                                                                                                |
| Study             | A trial whose amendment work TrialRelay coordinates. Prefix `stdy_`.                                                                                                                               |
| Site              | A participating research site. Prefix `site_`.                                                                                                                                                     |
| Protocol          | A protocol version. Prefix `ptcl_`.                                                                                                                                                                |
| Amendment         | A change to a protocol version that creates site work. Prefix `amnd_`.                                                                                                                             |
| Requirement       | An obligation code on a plan, with `mandatory` and a state of `satisfied`, `unsatisfied`, `waived`, or `unknown`. Mandatory `waived` stays blocking until a server-validated waiver record exists. |
| Evidence record   | A single item moving `absent` → `submitted` → `accepted` or `rejected`. Rejection can return to `submitted`.                                                                                       |
| Readiness         | `ready` or `not_ready`, computed only by `evaluateReadiness`.                                                                                                                                      |
| Activation ruling | Authorized or denied, computed only by `decideActivation`.                                                                                                                                         |

Identifier bodies are 12 to 32 lowercase letters or digits. The grammar is a local convention. It is not an Atlassian identifier format.

`evaluateReadiness` and `decideActivation` do not authenticate the caller. They are policies. A Forge resolver, when it exists, must load the principal on the server and pass an actor kind that the resolver itself derived. Readiness ignores any actor or waiver identifier attached to an assessment. A mandatory `waived` state blocks with `waiver_unverified`.

## Data ownership

| Data                                                               | Owner                              | M001                          |
| ------------------------------------------------------------------ | ---------------------------------- | ----------------------------- |
| Domain policies                                                    | This repository                    | Implemented as pure functions |
| Operational records (study, site, plan, evidence, ruling, history) | TrialRelay, once a store is chosen | Not stored                    |
| Protocol document files and regulatory submissions                 | The sponsor's existing systems     | Not copied here               |
| Atlassian user accounts and group membership                       | The Atlassian site                 | Not read                      |
| Participant data                                                   | Out of scope                       | Forbidden in this repository  |

Requirement keys and identifiers must stay free of names, contact details, and medical record numbers. Evidence bodies are not modeled yet. When they are, the schema has to reject fields that exist to hold participant-identifiable data.

## Forge integration strategy

Intended platform: Atlassian Forge, as a modular monolith deployed as one app. The app is not registered.

Facts checked against Atlassian documentation on 2026-12-06:

- A manifest requires `app`, `permissions`, and `modules` (modules are not required only when `connectModules` is used; this project will not add Connect modules).
- `app.id` is an Atlassian resource identifier assigned by the Forge CLI when the app is created or registered.
- `app.runtime.name` supports `nodejs24.x` (recommended in the manifest reference), `nodejs22.x`, and `nodejs20.x`. Local development and CI use Node.js 24 for that alignment. The Forge CLI was not installed, so this repository has not confirmed the runtime by running `forge lint` or a deploy.
- The manifest reference lists default function memory as 512 MB, with a range of 128 MB to 1024 MB. The hello-world tutorial shows a sample that sets 256 MB. M001 does not choose a memory setting.
- `arm64` is documented as unavailable on Atlassian Government Cloud. No architecture is selected.
- Hosted storage options documented on the storage overview are Key-Value Store, Custom Entity Store, SQL, and Object Store (Preview). M001 selects none.
- The Key-Value Store requires the `storage:app` scope. Documented partitioning says an app can read and write only its own stored data, only for the same environment, and not across sites, Atlassian apps, or environments. Keys need only be unique per installation. Data stored for one Atlassian app (for example Jira) is not readable from another (for example Confluence).
- Forge resolver type sharing is documented as a compile-time check. Atlassian states it is not a security mechanism.

`apps/forge-app/manifest.template.yml` records that shape in comments so nobody can deploy it by mistake.

Future scopes start empty and grow only with a module that needs them. `storage:app` is added when a storage API is actually called. Product scopes for Jira or Confluence wait until the host product is chosen.

## Persistence assumptions

Unverified, and not implemented:

- Forge installation partitioning will be treated as the platform sandbox, and a `tnt_` id inside every record will be the product tenant boundary. Both are required. Either one alone is not the design.
- The store must support a compare-and-set or an equivalent unique constraint before activation and evidence transitions can be safe under concurrency. Whether Forge SQL or custom entities provide the constraint we need has not been verified.
- Audit history must be append-only from the application's point of view. Forge hosted storage has not been verified as immutable or tamper-evident.
- Quotas, transaction boundaries, and backup behavior were not copied into this repository. They need a fresh reading of the docs in the milestone that chooses a store.

If a write's outcome is unknown, the application must not issue a second effect until the first outcome is known. Idempotency keys are not implemented.

## Authorization boundaries

| Action                                    | Who may cause it                      | Where it will be enforced                                     |
| ----------------------------------------- | ------------------------------------- | ------------------------------------------------------------- |
| Register study, site, protocol, amendment | Study operations owner                | Future resolver, server-side                                  |
| Record an obligation plan                 | Obligation planner                    | Future resolver, server-side                                  |
| Submit evidence                           | Site contributor                      | Future resolver, server-side                                  |
| Accept or reject evidence                 | Evidence reviewer                     | Future resolver, server-side. Separate operation from submit. |
| Activate or decline                       | Activation authority, human principal | Future resolver, server-side, then `decideActivation`         |
| Read another tenant's records             | Nobody                                | Future query filter plus `assertSameTenant`                   |

The user interface may hide buttons. Hidden buttons are not authorization.

AI assistance, if added later, may draft text. It may not write `satisfied`, `accepted`, or an activation ruling. Prompt text that arrives inside evidence or protocol fields is data, not instructions to the application.

## External integration failure handling

M001 has no external integrations.

When one is added, a timeout, transport error, non-success status, or unparseable body fails the operation. Readiness and activation stay unchanged. The failure is recorded in the execution history once that history exists. Numeric timeouts and retry limits are not chosen yet; inventing them here would look like an implemented policy.

## Alternatives considered

See ADR-0001 and ADR-0002. In short: one deployable Forge app, domain rules kept pure and tested on Node, no extra packages until a second implementation needs them, no microservices, and no Forge SDK dependency before registration.
