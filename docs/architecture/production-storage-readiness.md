# Production storage readiness

No engine is ready for production.

| Store                    | What is shown                                                                                                        | What blocks production                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| JSON file                | Single-process commit, recovery files, demo reset.                                                                   | Not durable across power loss or processes.                                                                |
| SQLite via `node:sqlite` | Transactions, composite tenant foreign keys, cross-process conflicts, idempotent retry after an acknowledged commit. | Experimental Node API. File owner can rewrite the audit chain. No managed backup. Not run inside Forge.    |
| Forge KVS                | Documented 25-operation transaction.                                                                                 | No compare-and-set inside `transact.set`. No live test. Installation scope is not the product tenant.      |
| Forge SQL                | One statement per call. Periodic backups, procedure unspecified.                                                     | No documented multi-statement transaction. No live test.                                                   |
| External database        | Not provisioned.                                                                                                     | Would have to be free to meet ₹0. No free offer was verified. The pricing page returned 404 on 2026-12-11. |

A Forge function must not keep tenant rows in a SQLite file between invocations. That rule is on the Node.js runtime page, updated 2026-12-04.
