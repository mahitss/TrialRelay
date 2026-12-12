# Authentication architecture

Status: Designed. Not implemented. No issuer, client id, or secret is configured.

The local command center session is a synthetic fixture. It is not this design.

## Options

| Option                                                               | What it proves                                                                                                                                                         | Cost                                                                                                                                                                                            | Decision                                                                            |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| OpenID Connect, authorization code with PKCE                         | The browser receives a code. The server redeems it and checks the issuer signature, audience, and expiry. The subject is an issuer subject, not a TrialRelay actor id. | ₹0 only if the operator already runs an issuer such as Keycloak or Authentik on a machine they already have. A hosted issuer's free tier was not treated as permanent. No tier was provisioned. | Required shape for a future human login. Not built.                                 |
| OAuth 2.0 authorization code with PKCE, without OIDC identity claims | Proves the authorization server issued a code. It does not by itself name a stable subject.                                                                            | Same as the issuer the operator chooses.                                                                                                                                                        | Not sufficient on its own.                                                          |
| Forge resolver `accountId`                                           | Atlassian account of the user who invoked a resolver. Absent on a schedule.                                                                                            | Forge usage is not unconditionally free. See the pricing correction in [runtime compatibility](runtime-compatibility.md).                                                                       | Not a self-hosted authenticator. Installation id is not the product tenant.         |
| Demo session cookie                                                  | HttpOnly, SameSite=Strict, loopback Origin, CSRF token, idle and absolute expiry, invalidate on logout and reset.                                                      | ₹0.                                                                                                                                                                                             | Stays a fixture. `Secure` is omitted because the demo is plain HTTP on `127.0.0.1`. |

## Server rules for a future issuer

1. The server verifies the token or code. The browser does not send a trusted actor id or tenant id.
2. Membership and role rows on the server produce permissions. A session is not permission to activate a site.
3. The session cookie is `HttpOnly`. `SameSite=Lax` is required when the issuer redirect is a cross-site top-level GET. `SameSite=Strict` fits a single-origin deployment. `Secure` is required on HTTPS.
4. Login creates a new session id. Idle expiry and absolute expiry both end the session. This milestone does not pick production durations beyond the demo's 15 minutes idle and 4 hours absolute, which remain demo values.
5. Logout deletes the server session. A later request with the old cookie is invalid. Deactivating a user deletes that user's sessions.
6. A failed login builds no `TrustedExecutionContext` and writes no idempotency record.
7. OIDC subjects are human principals. AI and system actors are not created from a user login.

No production OIDC issuer is named because none was selected. Credentials would be operator secrets and would not go in git.
