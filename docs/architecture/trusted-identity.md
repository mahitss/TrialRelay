# Trusted identity

Status: Boundary designed. Demo provider implemented. Forge provider not implemented.

## Flow

```text
HTTP or future Forge resolver
        |
        |  builds nothing from the browser body
        v
context provider
        |
        |  TrustedExecutionContext
        v
OperationalService
        |
        v
decideActivation and the authorization policy
```

The domain does not authenticate. `decideActivation` trusts the actor kind it is given. That is acceptable only because the provider, not the browser, chooses the kind. ADR-0006 still applies.

## Demo provider

`DemoContextProvider` constructs only when the mode is `local-synthetic-demo`. It maps a catalog key through the server session. It does not read `actorId` from a request. Hostile AI and system fixtures stay in the catalog so tests can prove the policy rejects them. They are not production users.

## Future Forge provider

A Forge resolver `context` includes `accountId`, `accountType`, `cloudId`, installation, and environment. The resolver reference, updated 2024-11-08, says not every context value is guaranteed secure for authorization. App context security, updated 2025-11-20, says resolver context parameters are secure and that browser `getContext` is not. Those pages disagree, so the fields this design will accept are listed in [identity propagation](identity-propagation.md). See [Forge resolver](https://developer.atlassian.com/platform/forge/runtime-reference/forge-resolver/) and [app context security](https://developer.atlassian.com/platform/forge/app-context-security/).

The future provider must:

- Ignore payload fields named actor, tenant, permissions, or site scope.
- Treat a missing `accountId` as no human principal.
- Treat scheduled and system invocations as non-human.
- Map installation plus an app-defined tenant key. The installation id alone is not the product tenant.
- Refuse to construct a context in the demo class.

Browser `getContext()` is not this provider. No Forge provider is registered in this milestone.
