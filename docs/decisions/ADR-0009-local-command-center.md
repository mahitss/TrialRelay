# ADR-0009: Local command center

- Status: Accepted for local synthetic demonstration.
- Date: 2026-12-10

## Context

M004 needs a usable operational workspace without a paid host, a second database, or a claim of Forge authentication.

## Decision

Serve a static HTML, CSS, and JavaScript interface from a Node HTTP server in `apps/command-center`. The server calls `OperationalService` and the existing JSON adapter. The browser sends a demo fixture name. The server maps that name to a fixed catalog. Request bodies cannot set actor, tenant, or permissions.

The server starts only when demo mode is explicitly enabled. Reset deletes only the configured synthetic file.

## Consequences

The interface is a local synthetic demo, not a Forge app and not production authentication. One process owns the JSON file. M002.1 remains partial and M002.2 remains blocked.
