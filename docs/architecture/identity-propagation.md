# Identity propagation

The trusted context still has to be built on the server. The browser does not get to set actor, tenant, or permissions.

| Field                | Forge resolver                                                                                | Node or self-hosted service                                    | Local demo                                           |
| -------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------- |
| Actor id             | `accountId` when the invocation has a user. Missing on a schedule.                            | Not implemented. Would come from the operator's authenticator. | Catalog actor id for the session fixture.            |
| Actor type           | Not a TrialRelay `human` / `ai` / `system` field. A missing user must stay non-human.         | Not implemented.                                               | Fixture type. AI and system fixtures stay non-human. |
| Product tenant       | Not `cloudId` and not the installation id. Those identify the Atlassian site and app install. | Not implemented.                                               | `tnt_demotenant01` from the server.                  |
| Study and site scope | Not in resolver context. Loaded from TrialRelay rows after the tenant is known.               | Same.                                                          | Site-bound fixtures only.                            |
| Permissions          | Not copied from the payload.                                                                  | Not implemented.                                               | `permissionsForRole` on the server.                  |
| Correlation id       | Generated on the server.                                                                      | Generated on the server.                                       | Generated per HTTP request.                          |

Installation identity and user identity are different. A scheduled invocation has no human principal and cannot accept evidence or activate a site. Payload fields with those names are ignored.

No topology in this milestone has a production authenticator.
