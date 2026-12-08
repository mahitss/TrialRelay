# M002.1 — Forge development-site validation

- Verdict: **M002.1 PARTIAL**
- Base: `origin/main` `e56dfdd21cf919033a776955820eff838b8da96c` (merge of PR #3, which contains `062e478`)
- Integrated head: `38bc0818821e676cd5ea5e90cd5e6511fd45cc0d` on `feat/m002-1-forge-live-validation`
- Date: 2026-12-07
- Cost: ₹0. No app was registered and no Forge resource was invoked.

## Integration

PR #5 (`c651e70dc362441b90465b52262b894ea0026a6e`) was merged into PR #4's branch with merge commit `38bc0818821e676cd5ea5e90cd5e6511fd45cc0d` at 2026-12-07T18:26:09Z. The merge was a normal merge commit. History was not rewritten. PR #4 remains open against `main` and was not merged.

PR #5 CI before the merge: https://github.com/mahitss/TrialRelay/actions/runs/47889650198 (success).

CI for merge commit `38bc081` on PR #4: push https://github.com/mahitss/TrialRelay/actions/runs/47890588938 (success) and pull request https://github.com/mahitss/TrialRelay/actions/runs/47890603605 (success).

Local unit tests still do not establish real Forge identity, authorization, installation isolation, storage consistency, or bundler behavior.

Live identity, installation, scheduled-trigger, and KVS experiments did not run. The Forge CLI is installed, and it is not logged in. A non-interactive session cannot complete `forge login` or the CLI's analytics prompt.

## Environment

| Item                                         | Value                                                                                                             | Label                  |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------- |
| OS                                           | Microsoft Windows NT 10.0.26300.0                                                                                 | VERIFIED               |
| Node.js                                      | v24.11.0                                                                                                          | VERIFIED               |
| pnpm                                         | 12.18.0                                                                                                           | VERIFIED               |
| npm registry                                 | `https://registry.npmjs.org/`                                                                                     | VERIFIED               |
| `strict-ssl`                                 | `true`                                                                                                            | VERIFIED               |
| `npm cache verify`                           | exit 0. Content verified: 7714 entries                                                                            | VERIFIED               |
| `npm view @forge/cli version`                | `16.1.0`                                                                                                          | VERIFIED               |
| `npm view @forge/cli@12.11.0 dist.integrity` | `sha512-Zgir72InyH+qh6IWxrssVfO/ua/pzZNGAYKcmwwfZj6rPjspHZGWx/Akd0ajUslWyXT7ndVwkrn7VCGIn26NzA==`                 | VERIFIED metadata only |
| Installed CLI                                | `npm install -g @forge/cli` exit 0. `npm list -g @forge/cli` reports `14.2.0`. `forge --version` prints `14.2.0`. | VERIFIED               |
| Forge home                                   | `%USERPROFILE%\.forge` does not exist                                                                             | VERIFIED               |
| Development site                             | Not created                                                                                                       | BLOCKED                |

The earlier `npx --yes @forge/cli@12.11.0 --version` failure was not a tampered tarball. The npm debug log shows `Error: Lock compromised` thrown from `libnpmexec` `with-lock.js` when the npx lock heartbeat aborted during a long install. Integrity checks were not disabled. The global install used the official registry with TLS verification left on. It did not retry alternate versions after a compromise signal. The registry's current version string (`16.1.0`) and the installed package (`14.2.0`) disagree; that discrepancy was not forced to one side.

## What was tested locally

`apps/forge-app/src/diagnostic-authorization.ts` checks a synthetic context object. Fixture preconditions passed is the only success result. That is not "human authenticated", not "Forge authorized the request", and not "business effect applied". Tests construct the context. They are not platform observations. Local unit tests do not establish real Forge identity, authorization, installation isolation, storage consistency, or bundler behavior. The M002.1 verdict remains **M002.1 PARTIAL**.

| Case                                                       | Local result                                                                                                                  | Label                   |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Principal present on a resolver fixture                    | Fixture preconditions passed. Readiness stays `not_ready`. A person was not authenticated and no business effect was applied. | VERIFIED as a unit test |
| Missing, blank, or short account id                        | `missing_principal`. Preconditions not satisfied.                                                                             | VERIFIED as a unit test |
| Payload `actor`, `accountId`, `tenantId`, `installationId` | Discarded with `void`. They do not replace the fixture context.                                                               | VERIFIED as a unit test |
| `invocation: "scheduled"`                                  | `automated_invocation`. Preconditions not satisfied.                                                                          | VERIFIED as a unit test |
| Null or blank installation id                              | `missing_installation`                                                                                                        | VERIFIED as a unit test |
| Installation id that fails the token grammar               | `invalid_installation`                                                                                                        | VERIFIED as a unit test |
| Record bound to a different installation                   | `installation_mismatch`. The fixture tenant key stays on the trusted installation id.                                         | VERIFIED as a unit test |
| Repeated operation id                                      | `duplicate_operation`. The in-memory set rejects the second call. This is not KVS behavior.                                   | VERIFIED as a unit test |

The server tenant key is `installation:<trusted installation id>`. It is not a sponsor id and not a research-site id. One Forge installation can still hold multiple sponsors. This function does not isolate sponsors inside an installation. ASSUMPTION from M002, not a live test.

## What was not tested

| Question                                       | Label      | Blocker                                                                      |
| ---------------------------------------------- | ---------- | ---------------------------------------------------------------------------- |
| Real resolver `accountId` and principal        | NOT TESTED | No logged-in Forge CLI and no development app                                |
| Human versus scheduled trigger on the platform | NOT TESTED | Same                                                                         |
| Live installation ARI                          | NOT TESTED | Same                                                                         |
| KVS transactions, concurrency, idempotency     | NOT TESTED | Same. Documentation from M002 is not repeated here as a test result          |
| Forge SQL behavior                             | NOT TESTED | Same                                                                         |
| `forge lint` of a real manifest                | BLOCKED    | CLI stops at the analytics prompt in a non-TTY session, and no app id exists |
| pnpm workspace packaging by the Forge bundler  | NOT TESTED | No deploy                                                                    |
| Two sponsors in one installation               | NOT TESTED | No site                                                                      |

`forge whoami` and `forge lint` both exited 1 with: `Error: Prompts can not be meaningfully rendered in non-TTY environments`, after asking to opt into analytics. No manifest was parsed.

## Operator checklist

Run these in your own terminal. Do not paste tokens, cookies, or secrets into chat. Stop if a step would create a paid plan or target a production site. None of these steps has been completed, so none is marked passed.

1. `forge login` — opens Atlassian's browser login.
2. `forge whoami` — confirm the authenticated account.
3. `forge --version` — record the CLI version.
4. Create or select a development site only.
5. In `apps/forge-app`, run `forge register` and record the generated app id. Do not publish credentials.
6. Replace the comment-only manifest template with the registered manifest, then run `forge lint`.
7. `forge install` into the development site only.
8. Only then start an isolated identity and installation-context diagnostic. Do not treat a local fixture as that result.

## Official next action

The first unchecked step is `forge login`.

## Cost

₹0. No production app, no paid plan, no external database.

## Recommendation

Do not build product resolvers on this boundary until a development installation has shown a real principal, a real installation id, and one storage transaction. Live Forge validation is not established. The local fixture only records whether its own preconditions passed.
