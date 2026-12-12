# ADR-0019: Runtime platform

- Status: No production platform is selected.
- Date: 2026-12-12

## Context

The SQLite adapter needs a process that can keep a database file and a transaction open. Forge functions are invocations. Disk under `/tmp` does not keep tenant data.

## Options

Forge-only, Forge UI plus an external Node service, a self-hosted Node process, or the current demo.

## Decision

Do not select a production platform. The only ₹0 place the tested SQLite file is allowed to live is a Node process the operator already runs. That process has no authenticator and no managed backup, so it is not production. Forge-only is not a host for this SQLite file. Whether `node:sqlite` loads in Forge is unverified, and durable tenant files there are against the published runtime rules.

## Consequences

The next platform step needs an operator development site before any Forge storage experiment, or an explicit decision to operate TrialRelay off Forge. This record is not permission to deploy.

## Evidence

[Runtime compatibility](../architecture/runtime-compatibility.md), [deployment topology](../architecture/deployment-topology.md), and [production storage readiness](../architecture/production-storage-readiness.md). Sources were read on 2026-12-12 from developer.atlassian.com pages dated 2026-12-04, 2026-09-01, and 2024-11-08.
