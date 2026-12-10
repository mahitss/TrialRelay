# M004 — Operational command center

Status: Implemented on `feat/m004-operational-command-center`. Not merged. Not deployed. Not Forge-authenticated.

Base: `main` at `2a07e5be191b361733acb6285f9db6e46ef2724c` (M003.7, pull request #18, merged). CI on that main commit succeeded in run `48558478276`.

The command center is a local Node server and static interface. No React, Vite, or Next.js dependency was added. Screens call `/api/*`, and those routes call `OperationalService`. KPI counts are derived from stored studies and sites. Evidence submission, review, readiness, and activation are separate commands. An AI fixture and a system fixture are denied by the existing human-only policy. Activation is refused while a mandatory obligation is unsatisfied.

Demo mode must be enabled by the server. The browser cannot supply an actor id. Reset rewrites only the configured synthetic file.

Local verification on this branch: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test` (93 passed, 0 failed), `pnpm secrets:check`, and `pnpm build`. The browser walk covered the portfolio, study workspace, evidence accept and resubmit, readiness blockers, a refused south activation, a successful north activation, and the activity list. A 768px viewport stacks the shell into one column. axe was not added.

CI run [48620287352](https://github.com/mahitss/TrialRelay/actions/runs/48620287352) succeeded on head `1aef5e9c2647f8efb07a64c7d9b6bc012e0bc9b3`.

M002.1 remains partial. M002.2 remains blocked. The local JSON store is still single-process and is not crash-proof. The audit chain is not a tamper-proof ledger. This milestone is not production-ready.
