# M009 — Self-hosted operational readiness

Status: Research and local tests. Not merged. Nothing was deployed. No production platform or storage engine is selected.

## Baseline

`origin/main` is `ce749da5ad302e725c903cf5c13d412e922c9c32`, the merge of pull request #24. M002.1 remains partial. M002.2 remains blocked.

## Verdict

**CONDITIONAL GO** for continued design of a self-hosted Node process.

The process can take an online SQLite backup, refuse a corrupt file, roll back a transaction that is still open at `close()`, and reject a browser actor field. It still has no issuer, and `node:sqlite` is experimental, so this is not a production system.

Stable-driver selection is **NO-GO**. See [ADR-0021](../decisions/ADR-0021-sqlite-driver-selection.md).

## Cost

| Place                         | Cash                                                                                                          | What remains                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Existing personal machine     | ₹0                                                                                                            | Power, disk, backup copies, and the operator's time.     |
| A free hosting tier           | Not used                                                                                                      | Not treated as permanent. No account was created.        |
| A new dedicated machine       | Outside ₹0 if it has to be purchased                                                                          | Not purchased.                                           |
| A managed database            | Outside ₹0                                                                                                    | Not provisioned.                                         |
| An external identity provider | ₹0 only for software the operator already runs, such as Keycloak or Authentik, on a machine they already have | Hosted free tiers were not verified and were not opened. |

Forge is not unconditionally free. Allowances and overage are in [runtime compatibility](../architecture/runtime-compatibility.md).
