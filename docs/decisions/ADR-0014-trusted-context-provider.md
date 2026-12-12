# ADR-0014: Trusted context provider

- Status: Accepted for the demo provider. The Forge provider is not built.
- Date: 2026-12-11

## Context

`decideActivation` trusts the actor kind on the context. The browser must not create that context.

## Options

Leave fixture resolution inside the HTTP handler. Or put it behind a provider that refuses non-demo modes.

## Decision

`DemoContextProvider` is the only provider. It requires `local-synthetic-demo`. The future Forge provider is specified in `docs/architecture/trusted-identity.md` and is not registered.

## Consequences

Demo workflows stay. A production mode cannot construct this provider. Rejected alternative: a Forge mock that returns a human account id.
