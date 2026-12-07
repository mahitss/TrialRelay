# Contributing

TrialRelay is maintained as a production codebase. Changes land through pull requests. Do not push implementation work directly to `main`.

## Branches

Use a short, lowercase branch name:

| Kind                 | Pattern        | Example                            |
| -------------------- | -------------- | ---------------------------------- |
| Feature or milestone | `feat/<slug>`  | `feat/m001-engineering-foundation` |
| Defect               | `fix/<slug>`   | `fix/readiness-empty-plan`         |
| Documentation        | `docs/<slug>`  | `docs/threat-model-replay`         |
| Tooling              | `chore/<slug>` | `chore/pin-node-24`                |

Milestone work stays on its milestone branch until the Principal Architect reviews it. Do not start the next milestone on an unreviewed branch.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <imperative summary>
```

Types: `feat`, `fix`, `docs`, `test`, `ci`, `chore`, `refactor`.

The subject states why the change exists when that is not obvious from the diff. Keep secrets, tokens, and real operational data out of commit messages.

## Pull requests

Every pull request uses the repository template:

- Summary.
- Files changed.
- Architecture decisions, including unverified assumptions.
- Security implications.
- Test evidence with the commands that were run.
- Known limitations.

A pull request needs a green CI run before review is requested. CI runs for pull requests targeting `main`, for pushes to `main`, and for pushes to `feat/**`, `fix/**`, `docs/**`, and `chore/**` branches. It installs dependencies with `pnpm install --frozen-lockfile`, then runs format check, lint, typecheck, unit tests, the secret scan, and the TypeScript build. Workflow permissions are `contents: read`. Do not add deployment jobs or repository secrets for routine verification.

Describe behavior you verified. Do not report a platform guarantee, a compliance certification, or a passing test that you did not run.

## Review

At least one reviewer reads the change. Milestone pull requests wait for the Principal Architect. The Product Owner accepts product-boundary changes.

Review looks for:

- Scope limited to the milestone.
- Domain rules that fail closed on unknown mandatory state.
- Evidence submission kept separate from acceptance.
- No path where AI or an unattended system actor activates a site or accepts evidence.
- Tenant isolation preserved in any new persisted shape.
- Server-side authorization designed for any new mutation, even if the handler is not built yet.
- Dependencies added only when the milestone uses them.
- No new broad Forge scopes, hardcoded credentials, or swallowed errors.

## Local checks

```bash
pnpm install
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm secrets:check
pnpm build
```

Node.js 24 or newer is required. The package manager is pnpm 12.18.0, committed through `pnpm-lock.yaml`.
