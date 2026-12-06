# M001 repository reconnaissance

Recorded at the start of implementation on 2026-12-06, before product files were added. Tool versions were observed on that machine. They are not a claim about GitHub-hosted runners.

## GitHub repository

| Item                          | Observation                                     |
| ----------------------------- | ----------------------------------------------- |
| Remote                        | https://github.com/mahitss/TrialRelay.git       |
| Visibility                    | Public                                          |
| Created                       | 2026-12-06T17:17:40Z (GitHub API)               |
| Pushed                        | 2026-12-06T17:17:42Z (GitHub API)               |
| Default branch                | `main`                                          |
| Size                          | 0                                               |
| Commits                       | None. `git clone` reported an empty repository. |
| License                       | None                                            |
| Description, topics, releases | None                                            |
| Open issues and pull requests | 0                                               |

Local clone:

- Workspace: `TrialRelay — Engineering ownership` on the implementation machine.
- `git status` before any files: on branch `main`, no commits, clean worktree.
- Remote `origin` points at the GitHub URL above.
- Existing files: none. Nothing was overwritten.
- Commit identity already configured for the machine was left unchanged.

## Local toolchain

| Tool       | Result                                          |
| ---------- | ----------------------------------------------- |
| Node.js    | v24.11.0                                        |
| npm        | 11.6.1                                          |
| pnpm       | 12.18.0                                         |
| Git        | 2.52.0.windows.1                                |
| Forge CLI  | Not on `PATH`. Not installed by this milestone. |
| GitHub CLI | Not on `PATH` at reconnaissance time.           |

Global npm packages observed included pnpm. They did not include `@forge/cli`.

## Atlassian Forge documentation read

Pages consulted on 2026-12-06:

- Manifest reference: https://developer.atlassian.com/platform/forge/manifest-reference/
- Forge scopes: https://developer.atlassian.com/platform/forge/manifest-reference/scopes-forge/
- Storage overview: https://developer.atlassian.com/platform/forge/storage/
- Key-Value Store: https://developer.atlassian.com/platform/forge/storage-reference/kvs/
- Custom entities: https://developer.atlassian.com/platform/forge/storage-reference/entities-manifest/
- Forge resolver: https://developer.atlassian.com/platform/forge/runtime-reference/forge-resolver/
- Jira hello-world tutorial (template shape only): https://developer.atlassian.com/platform/forge/build-a-hello-world-app-in-jira/

Findings used in the architecture document:

- Manifest needs `app`, `permissions`, and `modules`.
- `app.id` comes from the Forge CLI.
- Recommended runtime name in the manifest reference is `nodejs24.x`.
- `storage:app` enables the storage API.
- Key-value data is partitioned per installation, environment, and Atlassian app.
- Resolver TypeScript definitions are not a security boundary.

Not done, because the CLI and an app registration were unavailable:

- `forge create`, `forge register`, `forge lint`, and deploy.
- Selection of a host product module.
- Measurement of storage quotas against a live app.

## Initial state used for implementation

The repository was empty and clean. Implementation proceeds on `feat/m001-engineering-foundation` so `main` is not written directly. A pull request needs a base branch; an empty `main` may block PR creation until a commit exists on the remote default branch. That constraint is reported in the milestone result rather than solved by pushing M001 to `main`.
