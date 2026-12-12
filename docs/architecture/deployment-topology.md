# Deployment topology

Checked 2026-12-12. No option is selected as the production platform.

## Option A — Forge only

Forge UI, resolver, and Forge storage. Installation scope is not the TrialRelay `tnt_` tenant. Durable data would use KVS or SQL.

Fails the current transaction bar until a live experiment shows atomic business, audit, and idempotency writes with version conflicts. SQL still has no documented multi-statement transaction. KVS transactions do not document compare-and-set inside `transact.set`. A SQLite file is the wrong durability store because `/tmp` is ephemeral and tenant data must not remain on disk. **UNVERIFIED** whether `node:sqlite` even loads.

## Option B — Forge UI and an external Node service

The Forge page would call a Node process that owns the database. The Node process would check a signature or other proof that is not the browser payload. That proof does not exist in this repository. Hosting the process is ₹0 only when the operator already has a machine. No service was provisioned.

## Option C — Self-hosted Node

A Node 24 process can open the SQLite adapter that M007 tested: one transaction for the business row, version, idempotency key, and audit event, with cross-process conflicts. Authentication, backup, and disk custody are the operator's job. They are not built. The `node:sqlite` API is experimental.

## Option D — Local synthetic demo

The command center and JSON file. SQLite is a separate experiment. Demo cookies are not users. This option meets the ₹0 rule and makes no production claim.

## Requirement check

| Requirement                                    | A                                            | B                                                    | C                                                    | D                                 |
| ---------------------------------------------- | -------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------- | --------------------------------- |
| Atomic business, audit, and idempotency writes | Not shown on Forge storage                   | Only if the external database provides a transaction | Shown locally on SQLite                              | JSON file commit, one process     |
| Version conflicts across processes             | Not shown                                    | Not shown                                            | Shown locally                                        | Not shown                         |
| Product tenant isolation                       | App must add it on top of installation scope | App must enforce it                                  | App enforces it in SQLite foreign keys               | App filters in one file           |
| Retry after an uncertain commit                | Not designed                                 | Not designed                                         | Idempotency retry works after an acknowledged commit | Same idempotency rules in process |
| Migration and backup                           | Forge DDL or KVS is operator-unknown here    | Not designed                                         | File copy and schema versions. Not a managed backup. | Demo reset only                   |

No row is a production pass.
