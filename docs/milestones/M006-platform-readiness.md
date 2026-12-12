# M006 — Platform readiness

Status: Implemented on `feat/m006-platform-readiness`. Not merged. Not deployed. No storage engine is selected.

## Verified baseline

Fetched `origin/main` on 2026-12-11. `main` is `2c7ce636933bcc7db67f256138608bff279cfaa3`, the merge of pull request #20 at 2026-12-10T19:25:18Z. That matches the known M005 SHA.

The audited shape:

- `packages/domain` holds policies and does not import storage or UI.
- `packages/application` orchestrates commands. `OperationalDatabase.transact` is the only write boundary.
- `packages/infrastructure` has a memory adapter and a JSON adapter. The JSON adapter is single-process and not power-loss durable.
- `apps/command-center` resolves a demo session and calls the service. `DemoContextProvider` refuses any mode other than `local-synthetic-demo`.
- Authorization runs before idempotency replay. Activation re-reads readiness in the transaction.
- The audit chain is local SHA-256. It is not independently tamper-proof.
- M002.1 remains partial. M002.2 remains blocked.

Forge CLI `14.2.0` is installed. `forge whoami` produced no identity result before the check was stopped. No app id was read or created. `apps/forge-app/manifest.template.yml` is not a registered app.

## Verdict

**NO-GO** for building a real platform adapter.

Forge KVS documents a 25-operation transaction and last-write-wins unless `keyPolicy` is set on `kvs.set`. The documented `transact.set` does not take `keyPolicy`. Forge SQL's current reference limits each statement to one query, and the migration guide still says transactions are not supported. Neither behavior was executed. An external database is outside the ₹0 budget. Local conformance tests do not make either Forge store conformant.

The prerequisite for a later milestone is an authenticated development site and one concurrent multi-record experiment, or a transactional store that is already free to use. This milestone does not create that experiment.
