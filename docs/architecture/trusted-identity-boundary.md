# Trusted identity boundary

`TrustedExecutionContext` is built only in an adapter. The domain policy receives it and does not authenticate. `decideActivation` still trusts the actor kind it is given.

## Production construction

A future self-hosted adapter, which does not exist yet, would set:

| Field                   | Source                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Authenticated principal | Issuer plus subject from the verified token.                                                                     |
| Actor id                | Server row mapped from that principal. Not the browser field.                                                    |
| Actor type              | `human` for an OIDC user. `ai` and `system` come from server jobs, never from a user session.                    |
| Product tenant          | Membership row. Not an Atlassian cloud id and not a request field.                                               |
| Study and site scope    | Membership or an explicit server-side assignment. A missing site on a site-scoped command stays `site_mismatch`. |
| Permissions             | Role on the membership row, through `permissionsForRole`.                                                        |
| Correlation id          | Generated on the server for the request.                                                                         |
| Authentication method   | `oidc` once an issuer exists. The demo method is `local-synthetic-demo`.                                         |
| Provenance              | Server session id. The id is not returned to logs.                                                               |

The browser submits the business body: codes, versions, and an idempotency key. `carriesClientIdentity` rejects `tenantId`, `actorId`, `actorType`, `permissions`, `reviewedBy`, and `createdBy` on that body. Authorization still runs before an idempotency replay.

A valid session does not grant `site:activate`. Only the activation role does. An AI or system actor stays ineligible for human permissions.

The demo provider still refuses every mode other than `local-synthetic-demo`.
