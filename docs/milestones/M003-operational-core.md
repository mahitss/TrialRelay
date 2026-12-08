# M003 — Operational core

- Date: 2026-12-08
- Base: `main` at `b9c844c077afe2e08ac641d2cda7b80434064c54` (PR #10 merged)
- Cost: ₹0
- Forge was not called. No app was registered.

## Implemented and tested locally

`OperationalService` runs a synthetic study workflow: study, sites, protocol, amendment, obligation plan, site tasks, evidence submit, reject, resubmit, accept, readiness, activation, and decline. Trusted context comes from `createLocalTestExecutionContext`. That factory is not production authentication. Request objects do not carry actor or tenant identity.

The local store commits audit events with business changes, rejects stale evidence versions under concurrent commands, and rolls back when a transaction throws. A JSON file reloads a saved study.

## Not established

Live Forge authentication, installation isolation, Forge storage atomicity, and tamper-proof audit history. M002.1 remains partial. M002.2 remains blocked.
