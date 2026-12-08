# M002.5 — Security audit

- Date: 2026-12-08
- Baseline: `feat/m002-1-forge-live-validation` at `5be04334e74848403a7afc589793400435b4123e`
- PR #4 is open against `main` and was not merged
- PR #8 is merged. Its merge commit is the baseline above
- CI on that head was green: https://github.com/mahitss/TrialRelay/actions/runs/48005737060
- Cost: ₹0
- Forge login was not attempted

This audit does not mark M002.1 or M002.2 complete and does not start M003.

## Findings that were fixed

| ID  | Severity | Issue                                                                                                                                         | Change                                                                                                      |
| --- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| F1  | P1       | `evidence:accept` was allowed when both site ids were null, because the site check ran only when the target site was present.                 | Site, evidence, and activation permissions now require two valid matching site ids.                         |
| F2  | P2       | Audit timestamps matched a shape, so `2026-02-31T00:00:00Z` was accepted. Tenant and site strings were not parsed with the domain id grammar. | Timestamps must round-trip as real UTC instants. Tenant and site ids use `parseTenantId` and `parseSiteId`. |
| F3  | P2       | `permissionsForRole` was typed as a known role only, so a cast role had no explicit denial. Command-id failures were labeled `invalid_actor`. | Unknown roles return null. Command-id failures are `invalid_command`.                                       |

## Findings that were not code defects

| ID  | Severity | Conclusion                                                                                                                                                                                                    |
| --- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F4  | Residual | `decideActivation` still trusts the actor string it is given. ADR-0002 keeps that as policy, not authentication. Callers must run `authorizeTrustedCommand` first. The type system does not force that order. |
| F5  | Residual | Nothing copies a client payload into `TrustedCommandContext`. A future caller could still do that. The function cannot detect the mistake.                                                                    |
| F6  | Residual | Two versioned evidence calls with the same version both return `applied`. ADR-0004 still defers the atomic store.                                                                                             |
| F7  | Residual | Audit append does not prevent a later process from discarding the array. No hash is claimed.                                                                                                                  |

No P0 defect was found. Live Forge authentication, installation isolation, and storage atomicity remain unverified.
