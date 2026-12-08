# Forge live identity validation

Date: 2026-12-07. This file separates unit fixtures from platform observations.

## Live result

No authenticated Forge invocation was performed. `%USERPROFILE%\.forge` is absent. `forge whoami` did not reach an account check because the CLI required an interactive analytics prompt.

Label: NOT TESTED for every live identity question.

## Unit boundary

Module: `apps/forge-app/src/diagnostic-authorization.ts`.

Rules encoded and tested:

1. Fixture preconditions pass only for `invocation: "resolver"` plus an account id of 8 to 128 non-space characters and a well-formed installation id. The result field is `fixturePreconditionsSatisfied`. It does not mean a human was authenticated.
2. `invocation: "scheduled"` is `automated_invocation`. Preconditions are not satisfied.
3. `ClientPayload` is discarded with `void input.payload`. Forged actor, account, tenant, and installation values do not replace the fixture context.
4. The tenant key is `installation:` plus the fixture installation id. A payload tenant never becomes that key.
5. A record whose installation id differs from the fixture installation is `installation_mismatch`.
6. Missing and malformed installation ids fail closed.
7. A repeated operation id is `duplicate_operation`. The set is supplied by the test. This is not KVS behavior and no business effect is represented.
8. Readiness is computed by `evaluateReadiness([])`, which is not ready, on every path.

The returned object does not include `humanAuthorized` or `effectApplied`. These tests do not prove that a Forge resolver context contains `accountId` or `installationId`. Live Forge validation is not established.

## Sponsor versus installation versus research site

| Boundary                | What this milestone showed                                                                                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forge installation      | Used as the only server-derived tenant key in the fixture. Live isolation between two installations was NOT TESTED.                                                                |
| Sponsor or organization | Not represented. Installation isolation is not sponsor isolation. ASSUMPTION: multiple sponsors on one site need an additional server-side key that this experiment does not have. |
| Research site           | Not represented. A site id inside one installation is application data, not the platform tenant.                                                                                   |

Deny by default is the fixture's behavior when any required trusted field is missing. It has not been observed inside Forge.

## Logging

The diagnostic return value contains the trusted account id and installation id. Tests keep those values in process memory. No resolver logs them. No token, cookie, or clinical identifier is stored.
