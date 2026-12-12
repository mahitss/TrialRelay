# ADR-0020: Authentication boundary

- Status: Accepted for design. No issuer is configured.
- Date: 2026-12-12

## Context

Self-hosting needs a human principal that the server verifies. The demo session and `createLocalTestExecutionContext` are fixtures. Forge `accountId` identifies an Atlassian user on a resolver invocation, not a TrialRelay product tenant.

## Decision

Do not implement an identity provider in this repository. A future human login must be OpenID Connect authorization code with PKCE, redeemed and checked on the server. Membership rows produce the tenant and permissions. Browser fields named actor, tenant, or permissions stay rejected. AI and system actors are not OIDC users. The demo cookie remains the synthetic command center.

## Consequences

There is no production login. A self-hosted deployment is blocked until the operator supplies an issuer they already run, or explicitly accepts a hosted issuer's current terms. This record is not permission to deploy.

## Evidence

[Authentication architecture](../architecture/authentication-architecture.md) and [trusted identity boundary](../architecture/trusted-identity-boundary.md).
