# Forge app packaging validation

Date: 2026-12-08.

## Result

NOT TESTED. Packaging was not exercised because login failed and no app id was issued.

## Current tree

| Item                                   | State                                                         | Label                              |
| -------------------------------------- | ------------------------------------------------------------- | ---------------------------------- |
| `pnpm-workspace.yaml`                  | Includes `apps/*` and `packages/*`                            | VERIFIED by reading the file       |
| `@trialrelay/forge-app`                | Private package, `"type": "module"`, no `@forge/*` dependency | VERIFIED by reading `package.json` |
| `manifest.template.yml`                | Comment-only. Not a deployable manifest.                      | VERIFIED by the existing unit test |
| Domain import inside the Forge bundler | Not run                                                       | NOT TESTED                         |
| `forge lint`                           | Exit 1 with `manifest-file-required` for `manifest.yml`.      | FAILED                             |
| `forge install`                        | Not run                                                       | NOT TESTED                         |

No host product was selected. No production manifest was written, because writing an `app.id` before `forge register` would invent one.

## Runtime

Local Node is v24.11.0. The documented Forge runtime name `nodejs24.x` was recorded in M002. This session did not deploy a function, so runtime compatibility on Forge remains NOT TESTED.
