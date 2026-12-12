# M009 — Self-hosted operational readiness

Status: Merged. Pull request #25. Merge commit `a5e98cbaaf587de49b462dd257a0dad067106471` on 2026-12-12. Nothing was deployed. No production platform or storage engine was selected.

## Accepted scope

M009 recorded a server-verified OpenID Connect boundary and did not implement an issuer. It kept the experimental `node:sqlite` adapter, tested an online backup and a corrupt-file refusal, and showed that `close()` rolls back a transaction that is still open. Stable-driver selection is **NO-GO**. See [ADR-0021](../decisions/ADR-0021-sqlite-driver-selection.md).

## Verdict

**CONDITIONAL GO** for continued design of a self-hosted Node process.

The process still has no issuer, and `node:sqlite` is experimental, so M009 is not a production system. M009.1 hardens restore validation and shutdown on that same local adapter. M009.2 makes that validation open read-only. Neither changes this verdict.

## Cost

| Place                         | Cash                                                                                                          | What remains                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Existing personal machine     | ₹0                                                                                                            | Power, disk, backup copies, and the operator's time.     |
| A free hosting tier           | Not used                                                                                                      | Not treated as permanent. No account was created.        |
| A new dedicated machine       | Outside ₹0 if it has to be purchased                                                                          | Not purchased.                                           |
| A managed database            | Outside ₹0                                                                                                    | Not provisioned.                                         |
| An external identity provider | ₹0 only for software the operator already runs, such as Keycloak or Authentik, on a machine they already have | Hosted free tiers were not verified and were not opened. |

Forge is not unconditionally free. Allowances and overage are in [runtime compatibility](../architecture/runtime-compatibility.md).

M002.1 remains partial. M002.2 remains blocked.
