# M002.2 — Forge development environment

- Verdict: **M002.2 BLOCKED**
- Date: 2026-12-08
- Base: `feat/m002-1-forge-live-validation` at `fc9547a0fe49d951b620875255d6360e1eb0a494`
- That head contains merge commit `38bc0818821e676cd5ea5e90cd5e6511fd45cc0d`
- PR #4 remains open against `main`. CI on `fc9547a` was green before this branch: https://github.com/mahitss/TrialRelay/actions/runs/47890876959
- Cost: ₹0
- M002.1 remains **PARTIAL**. This milestone does not change that.

No development app was registered. No site was selected. No resolver ran. No live identity or storage result is claimed.

## Authentication attempt

Environment: Windows, Node v24.11.0, Forge CLI 14.2.0. `FORGE_DISABLE_ANALYTICS=1` was set so the CLI's analytics prompt did not block the command. That variable is read by the installed CLI. It does not disable TLS or package integrity checks.

| Check         | Command           | Exit | Result                                                                                                                              | Label    |
| ------------- | ----------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------- | -------- |
| CLI version   | `forge --version` | 0    | Printed `14.2.0`. Also warned that 16.1.0 is current. The CLI was not upgraded in this session.                                     | VERIFIED |
| Session       | `forge whoami`    | 1    | `Error: Not logged in. If a local keychain is available, run forge login, otherwise set environment variables before trying again.` | FAILED   |
| Browser login | `forge login`     | 1    | Printed `Press Ctrl+C to cancel.` then `Error: Prompts can not be meaningfully rendered in non-TTY environments`                    | FAILED   |

No account identifier was available. No `.forge` file was read. No token was requested.

## What did not happen

| Step                                          | Label                                                                                                 |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Confirm a development site                    | NOT TESTED                                                                                            |
| Free-tier charge check against a real site    | NOT TESTED. No signup or payment screen was reached.                                                  |
| `forge register`                              | NOT TESTED                                                                                            |
| Real manifest                                 | NOT TESTED. `manifest.template.yml` is still comments only and is not deployable.                     |
| `forge lint`                                  | FAILED. Exit 1. The CLI required `apps/forge-app/manifest.yml` and reported `manifest-file-required`. |
| `forge install`                               | NOT TESTED                                                                                            |
| Resolver invocation                           | NOT TESTED                                                                                            |
| Scheduled trigger                             | NOT TESTED                                                                                            |
| pnpm workspace packaging by the Forge bundler | NOT TESTED                                                                                            |

## Operator step

The next command has to be run in the Product Owner's own terminal, where a prompt can be shown:

```text
forge login
```

Complete the Atlassian browser login there. Do not paste tokens, cookies, or API tokens into chat. After `forge whoami` succeeds, registration of a development app can be attempted. Stop if Atlassian asks for a payment method.

## Safety

No production deploy, no paid database, no clinical data, and no storage-engine decision. M003 stays locked.
