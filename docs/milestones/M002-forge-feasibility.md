# M002 — Forge feasibility

- Status: Investigation complete. Not a product release.
- Baseline: `main` at `9d9fc4ceacd3d0470e9beab344a20000f6abb00b`
- Documentation retrieved: 2026-12-07
- Recommendation: **conditional go**

TrialRelay can keep using Atlassian Forge as the candidate host platform. This spike does not prove that a deployed Forge app safely enforces identity, tenancy, evidence review, or activation. Those controls are not implemented, and the experiments that require a registered app were not run.

## Executive summary

Official Forge documentation supports a Node.js 24 runtime, a pure TypeScript domain called from resolvers, installation-scoped hosted storage, and a Custom UI resolver context that Atlassian says is safe for authorization. User-facing invocations stop after 25 seconds. Scheduled triggers run with no user principal. Key-value transactions are documented. Forge SQL, on the migration guide retrieved the same day, still says transactions are not supported.

What was not proven:

- A Forge CLI lint or deploy of this repository.
- The live contents of `context` on an installed app.
- That installation storage isolates two sponsors who share one Atlassian site.
- An atomic audit append together with an evidence transition on SQL.
- A host product fit with clinical-operations users.

No app was registered. No app id was invented. No production deploy. No paid resource. Domain behavior from M001.1 is unchanged.

## Methodology

1. Confirm `main` is `9d9fc4ceacd3d0470e9beab344a20000f6abb00b` before branching.
2. Read current pages on `developer.atlassian.com` on 2026-12-07. Each finding below names the page.
3. Run local experiments and record command output. Missing Atlassian credentials stay `UNVERIFIED`.
4. Classify every material claim as `DOCUMENTED`, `EXPERIMENTALLY_VERIFIED`, `INFERRED`, `UNVERIFIED`, or `UNSUPPORTED`.

Blog posts and community threads are not treated as platform guarantees. One Atlassian-authored migration guide is used as documentation.

## Platform assumptions

| Assumption                                                                       | Class                                                                                                                                    |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Forge remains a modular monolith: one app, domain package free of `@forge/*`.    | `INFERRED` packaging. Domain independence is `EXPERIMENTALLY_VERIFIED` locally. Forge bundling of the workspace package is `UNVERIFIED`. |
| One installation is one customer tenant until a product decision says otherwise. | `INFERRED`. Installation partitioning is `DOCUMENTED` for hosted storage. It does not by itself separate sponsors inside one site.       |
| The host product is not selected.                                                | Decision deferred.                                                                                                                       |
| The storage engine is not selected.                                              | Decision deferred. See ADR-0004.                                                                                                         |

## Runtime

Details and links: [forge platform assessment](../architecture/forge-platform-assessment.md).

| Question                 | Finding                                                                                                                 | Class                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Node.js runtime          | Manifest reference lists `nodejs24.x` as recommended, plus `nodejs22.x` and `nodejs20.x`.                               | `DOCUMENTED`                                        |
| Local Node               | This machine is Node `v24.11.0`. That matches the major version name. It does not prove the Forge runner.               | `EXPERIMENTALLY_VERIFIED` for the local binary only |
| TypeScript domain import | `@trialrelay/domain` imports with no `@forge/` reference and still fail-closes a mandatory waiver.                      | `EXPERIMENTALLY_VERIFIED`                           |
| UI invocation time       | User-facing and Forge Remote UI invocations stop after 25 seconds.                                                      | `DOCUMENTED`                                        |
| Scheduled / async time   | Functions used only as async consumers or scheduled triggers default to 55 seconds and can be raised up to 900.         | `DOCUMENTED`                                        |
| Memory                   | Default 512 MB, range 128–1024 MB.                                                                                      | `DOCUMENTED`                                        |
| Timeout mid-write        | The invocation is stopped. Whether an in-flight storage call commits is not stated on the limits page.                  | `UNVERIFIED`                                        |
| Long planning jobs       | A 25-second UI call is the wrong place for a multi-step external workflow. Async events are the documented longer path. | `DOCUMENTED` limit, `INFERRED` architecture         |

Readiness evaluation of an in-memory plan fits the 25-second limit. A resolver that fans out to many sites and external document systems can be stopped. The domain function has no I/O, so the limit applies to the resolver around it.

## Identity and authorization

Details: [identity and tenant boundaries](../security/forge-identity-and-tenant-boundaries.md).

`decideActivation` remains a pure policy. It is not authentication. `EXPERIMENTALLY_VERIFIED` by reading the source and the existing tests. No resolver was added.

| Question                                        | Finding                                                                                                                                                     | Class                                                                                                          |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| How a Custom UI resolver sees the caller        | Resolver `context` is documented to include `accountId`, `accountType`, `cloudId`, `installContext`, `installation`, and environment fields.                | `DOCUMENTED` shape. Live values `UNVERIFIED`.                                                                  |
| What may be used for authorization              | App context security says Custom UI resolver context parameters are secure and valid for authorization. `getContext` from the bridge is explicitly not.     | `DOCUMENTED`                                                                                                   |
| Client actor, role, tenant, approver, waiver id | Shared responsibility says apps must not rely on client-supplied data alone for identity or permissions. Payload is the invoke body, separate from context. | `DOCUMENTED` rule. No live bypass test.                                                                        |
| Human versus automation                         | Scheduled triggers document `principal` as undefined because no user is involved. A missing principal must not activate a site.                             | `DOCUMENTED`                                                                                                   |
| Admin impersonation                             | Function arguments document `actorAccountId` as the admin during impersonation, with `principal` naming the impersonated user.                              | `DOCUMENTED`. TrialRelay behavior for that case is `INFERRED`: deny activation while impersonation is present. |
| Missing identity                                | Not specified as a single error code. The safe application rule is to deny the mutation.                                                                    | `INFERRED`                                                                                                     |
| Permission denied                               | Atlassian documents product permission APIs the app must call before `asApp()`. This repository has not called them.                                        | `DOCUMENTED` duty, `UNVERIFIED` behavior                                                                       |
| UI Kit resolver guarantee                       | The security page's explicit sentence is under Custom UI resolver, not UI Kit.                                                                              | `UNVERIFIED` for UI Kit                                                                                        |

## Tenant isolation

Forge Key-Value Store documentation says stored data is namespaced by installation: an app cannot read another installation, environment, site, or Atlassian app. SQL documentation describes a per-install database with separate size caps for production, staging, and development.

That partition is the platform sandbox. It is not an application tenant check. Two sponsors in one Jira or Confluence site share one installation. A client-supplied `tenantId` must be ignored. The server should derive the tenant from `installation` / `installContext` and, if multiple sponsors per site are ever allowed, from a mapping stored under that installation and authorized on the server.

Negative tests, once a development app exists:

- Same study key, two installation contexts, no shared read.
- Same installation, two tenant ids, a request stamped with tenant B cannot read tenant A's record.
- Payload `tenantId` different from the server-derived tenant is rejected.

Those tests were not executed. `UNVERIFIED`.

## Storage comparison

| Need                      | Key-Value Store                                         | Forge SQL                                                                   | External store                     |
| ------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------- |
| Install isolation         | `DOCUMENTED`                                            | `DOCUMENTED` per-install limits and partitioning                            | App-owned. `UNVERIFIED` here       |
| Multi-key atomic write    | `DOCUMENTED` transaction, max 25 operations, 4 MB       | Migration guide: transactions not yet supported. One statement at a time.   | Depends on the product. Not chosen |
| Query                     | Key and indexed custom entities. Not a relational model | MySQL-compatible syntax, with documented query timeouts and no foreign keys | Not chosen                         |
| Size                      | 240 KiB per value. 500 character key                    | 1 GiB production install, 128 MiB development                               | Not chosen                         |
| Audit immutability        | Not documented as tamper-proof                          | Not documented as tamper-proof. Periodic backups are documented             | Not claimed                        |
| Idempotency               | Not found as a platform feature in the pages read       | Same                                                                        | `UNVERIFIED`                       |
| Cost above free allowance | Reads and writes billed per GB                          | Compute, requests, and GB-hours billed                                      | Would add another vendor           |

No engine is selected. ADR-0004 records the deferral. Persistence was not implemented.

## Evidence and audit

The domain already separates submit and accept. That is local policy, not storage.

An append-only audit list in application code is not cryptographic immutability. Neither KVS nor SQL was documented as a tamper-proof ledger. A caller who can write the store can rewrite history unless a future design adds a separate, tested constraint. That constraint was not verified.

Evidence files should not be stored as clinical documents in this repository. Forge Object Store is a documented preview-capable file store on the storage overview and is on the paid pricing table. Whether TrialRelay should put files there is `UNVERIFIED`. The working assumption is metadata in Forge and a reference to an external document system chosen later.

Concurrency: two accepts of one submission need a compare-and-set or a unique constraint. KVS transactions can group a read-style check and a write only within the documented transaction operations. Conditional update semantics were not executed. `UNVERIFIED`.

## Host product

| Host                                               | Why it was considered                                                                                          | Why it is not selected                                                                        |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Jira, including Jira Service Management issue view | Documented issue panel, project page, project permission, and workflow modules match task and permission work. | A Jira issue is not a study, a site, or an activation record. No user validated that mapping. |
| Confluence                                         | Documented content modules suit pages and references.                                                          | Poor fit for task state, review queues, and activation permissions.                           |
| Compass                                            | Component catalogue.                                                                                           | Not an operations workflow for research sites.                                                |
| Bitbucket                                          | Repository workflows.                                                                                          | Not the clinical operations surface.                                                          |

Recommendation, `INFERRED`: if a host is required for the next probe, use a Jira development site and a global or project page rather than pretending each amendment is only an issue panel. Do not lock that in an accepted ADR.

## Packaging

`apps/forge-app/manifest.template.yml` is comments only. The feasibility test asserts it has no active YAML and no app ARI. `EXPERIMENTALLY_VERIFIED`.

`forge` is not on `PATH`. A one-shot `npx @forge/cli` version check was attempted and is recorded in the experiment log below. The placeholder was not linted as a valid app. No app id was added.

The domain package does not depend on Forge. A resolver, when written, should import `@trialrelay/domain` and keep `@forge/*` inside `apps/forge-app`. Whether the Forge bundler accepts the pnpm workspace is `UNVERIFIED`.

## Experiments

Environment: Windows, Node `v24.11.0`, pnpm `12.18.0`, repo `feat/m002-forge-feasibility` from `9d9fc4c`. No Atlassian login was used.

| ID     | Procedure                                                          | Result                                                                                                                                                                    | Class                                                                                   |
| ------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| EXP-01 | `Get-Command forge`, then `npx --yes @forge/cli@12.11.0 --version` | CLI is not on `PATH`. npx exited 1 with `npm error code ECOMPROMISED` and `npm error Lock compromised` before a Forge binary ran. The integrity failure was not bypassed. | Absence and the failed fetch are `EXPERIMENTALLY_VERIFIED`. CLI version is `UNVERIFIED` |
| EXP-02 | Compare local `node -v` with the manifest runtime list             | Local `v24.11.0`. Documented runtime name `nodejs24.x`. Forge itself was not invoked.                                                                                     | Local match `EXPERIMENTALLY_VERIFIED`. Platform runtime `DOCUMENTED`                    |
| EXP-03 | `tests/unit/m002-feasibility.test.ts` imports `@trialrelay/domain` | Mandatory waiver stays `waiver_unverified` with extra client fields. Sources contain no `@forge/`.                                                                        | `EXPERIMENTALLY_VERIFIED`                                                               |
| EXP-04 | Resolver identity                                                  | Requires a registered app and installation. Not run.                                                                                                                      | `UNVERIFIED`                                                                            |
| EXP-05 | Installation context                                               | Same prerequisite. Not run.                                                                                                                                               | `UNVERIFIED`                                                                            |
| EXP-06 | Storage behavior                                                   | Documentation only. No sandbox call.                                                                                                                                      | `DOCUMENTED` limits, behavior `UNVERIFIED`                                              |
| EXP-07 | Permission behavior                                                | No product API call.                                                                                                                                                      | `UNVERIFIED`                                                                            |
| EXP-08 | Manifest validation                                                | Placeholder has no deployable document. `forge lint` was not run because no app is registered and the template is not a manifest.                                         | Static check `EXPERIMENTALLY_VERIFIED`. CLI lint `UNVERIFIED`                           |

`npx --yes @forge/cli@12.11.0 --version` was run from the repository root on 2026-12-07. Exit code 1. Output included `npm error code ECOMPROMISED` and `npm error Lock compromised`. No Forge version was printed.

## Security

The threat table is in [forge identity and tenant boundaries](../security/forge-identity-and-tenant-boundaries.md). Highest gaps: forged payload identity, shared-site tenants, unverified storage atomicity, and audit rewrite. No regulatory compliance is claimed.

## Cost

Retrieved from the Forge platform pricing page on 2026-12-07. Allowances are per app per month, not unlimited.

| Capability        | Free monthly allowance | Overage                 |
| ----------------- | ---------------------- | ----------------------- |
| Function duration | 200,000 GB-seconds     | $0.000025 per GB-second |
| KVS reads         | 0.1 GB                 | $0.055 per GB           |
| KVS writes        | 0.1 GB                 | $1.090 per GB           |
| SQL compute       | 1 hour                 | $0.143 per hour         |
| SQL requests      | 100,000                | $1.929 per million      |
| SQL stored        | 730 GB-hours           | $0.00076850 per GB-hour |

The page says an app that stays inside the allowance is not charged. This spike spent ₹0. A development site and an Atlassian account are prerequisites for install experiments. Their current price was not re-checked and is `UNVERIFIED`.

## Unresolved questions

1. Does a UI Kit resolver get the same authorization guarantee as a Custom UI resolver?
2. What does a real `context` contain for an anonymous or unlicensed user?
3. Can KVS express compare-and-set for one evidence record plus one audit row?
4. Does the Forge bundler consume this pnpm workspace?
5. Which host product will operations users actually use?
6. Where do evidence files live?

## Go / no-go

**Conditional go.**

Continue with Forge as the platform candidate. Do not build study, evidence, or activation features until a development installation has shown the trusted context fields and a storage proof for one atomic transition. Do not register a production app in that work.

M003, if approved, should be that probe. It should not be the product workflow.
