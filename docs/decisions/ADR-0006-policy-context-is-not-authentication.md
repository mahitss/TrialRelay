# ADR-0006: A policy context is not authentication

- Status: Accepted for the domain package.
- Date: 2026-12-08

## Context

Review and activation must fail closed unless a human is authorized for the tenant and the site. The domain package cannot see a Forge principal. ADR-0004 has not chosen a store. ADR-0005 keeps acceptance as its own evidence transition.

## Decision

`authorizeTrustedCommand` evaluates a context the server is supposed to have built. The result `policy_allowed` means the fixture or the server-supplied value met the policy. It does not mean a person was authenticated.

Human-only permissions are `evidence:accept`, `evidence:reject`, and `site:activate`. `ai` and `system` are denied those permissions even when the context lists them. Site match is a separate check from tenant match.

Versioned evidence commands and audit events describe what a future adapter must commit. They do not perform that commit.

## Consequences

Callers must not pass client actor, tenant, or site fields into the trusted context. Tests that construct a context are labeled as policy tests.

## Unverified

The live mapping from a Forge principal to this context. That remains blocked while the CLI is not logged in.
