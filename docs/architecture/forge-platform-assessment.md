# Forge platform assessment

Retrieved 2026-12-07 from Atlassian developer documentation. This is an assessment, not a deployment record.

## Sources

- Manifest reference: https://developer.atlassian.com/platform/forge/manifest-reference/
- Invocation limits: https://developer.atlassian.com/platform/forge/limits-invocation/
- Function module: https://developer.atlassian.com/platform/forge/manifest-reference/modules/function/
- Forge resolver: https://developer.atlassian.com/platform/forge/runtime-reference/forge-resolver/
- Function arguments: https://developer.atlassian.com/platform/forge/function-reference/arguments/
- App context security: https://developer.atlassian.com/platform/forge/app-context-security/
- Scheduled trigger module: https://developer.atlassian.com/platform/forge/manifest-reference/modules/scheduled-trigger/
- Scheduled trigger arguments: https://developer.atlassian.com/platform/forge/function-reference/scheduled-trigger/
- Shared responsibility: https://developer.atlassian.com/platform/forge/shared-responsibility-model/
- Storage overview: https://developer.atlassian.com/platform/forge/storage/
- Key-Value Store: https://developer.atlassian.com/platform/forge/storage-reference/kvs/
- KVS transactions: https://developer.atlassian.com/platform/forge/storage-reference/kvs-transactions/
- KVS limits: https://developer.atlassian.com/platform/forge/limits-kvs-ce/
- SQL limits: https://developer.atlassian.com/platform/forge/limits-sql/
- SQL migration guide: https://developer.atlassian.com/platform/forge/storage-reference/sql-migration-guide/
- Platform limits: https://developer.atlassian.com/platform/forge/platform-quotas-and-limits/
- Pricing: https://developer.atlassian.com/platform/forge/forge-platform-pricing/
- Jira modules: https://developer.atlassian.com/platform/forge/manifest-reference/modules/index-jira/
- Jira issue panel: https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/

## Runtime model

A Forge app is described by `manifest.yml`. The manifest reference requires `app`, `permissions`, and `modules`. `app.id` is an Atlassian resource identifier assigned by the Forge CLI. `app.runtime.name` accepts `nodejs24.x` (recommended), `nodejs22.x`, and `nodejs20.x`.

Functions are invoked and then stopped. The invocation limits page, retrieved 2026-12-07, states:

- User-facing runtime, including UI modules invoked by Forge Remote: 25 seconds.
- Async events and scheduled triggers: default 55 seconds, maximum 900 seconds when `timeoutSeconds` is set. The function module page says `timeoutSeconds` does not apply to ordinary functions.
- Memory: default 512 MB, maximum 1,024 MB.
- Front-end invoke request payload: 500 KB. Response: 5 MB.
- Ephemeral disk: 512 MB under `/tmp`, only for the invocation. The page says not to persist tenant data there.

`DOCUMENTED`. This repository has not deployed a function, so timeout and memory behavior are not `EXPERIMENTALLY_VERIFIED`.

## Domain package

`packages/domain` has no `@forge/*` import. `tests/unit/m002-feasibility.test.ts` imports the package and checks the mandatory-waiver rule. That is local Node, not the Forge bundler.

`INFERRED`: a future resolver in `apps/forge-app` can import the package and pass platform context in, leaving policy free of the SDK. `UNVERIFIED`: `forge deploy` bundling of the pnpm workspace.

## Environments

The resolver context type includes `environmentId` and `environmentType`. The SQL limits page separates production, staging, and development storage caps. License information is documented as absent in development and staging.

`DOCUMENTED` that environments differ. `UNVERIFIED` which names this app would receive, because no app exists.

## Host comparison

No host was installed.

| Product                 | Documented surface used in this assessment                                                                                                   | Fit for TrialRelay                                                                                      | Class                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Jira                    | Issue panel, project page, project and global permissions, workflow modules. Issue panel content is visible to users who can edit the issue. | Task and permission vocabulary is the closest match. An issue is not a study or an activation decision. | `DOCUMENTED` modules. Fit is `INFERRED`. |
| Jira Service Management | The issue panel page says that module also works there.                                                                                      | Same mapping problem, plus a service-desk queue model that was not validated with operations users.     | `DOCUMENTED` overlap. Fit `INFERRED`.    |
| Confluence              | Content and page modules listed in the Forge module index.                                                                                   | Useful for references. Weak for review state and activation.                                            | `INFERRED`                               |
| Compass                 | Component modules.                                                                                                                           | Not an execution workflow.                                                                              | `INFERRED`                               |
| Bitbucket               | Repository modules.                                                                                                                          | Not the operations surface.                                                                             | `INFERRED`                               |

Recommendation: do not declare a product module in M002. The next probe, if approved, should be a Jira development installation used only to print trusted context and exercise one storage call. That is not a decision that Jira is the product.

## Packaging

Current `apps/forge-app/manifest.template.yml` is a comment file. It cannot be deployed. Adding a synthetic `app.id` would claim a registration that does not exist. `UNSUPPORTED` as a deployable manifest, by construction.

Permissions stay empty until a module needs a scope. `storage:app` is the documented scope for the storage API and should be added only with the first storage call.
