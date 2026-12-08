# Tenant isolation

Status: M002.3 policy. Not a live Forge installation test.

## Boundaries

| Boundary                        | Rule                                                                                      | Code                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Tenant                          | Two ids may be used together only when both parse as `tnt_` identifiers and are equal.    | `assertSameTenant`.                                             |
| Sponsor inside one installation | Not modeled. Installation isolation is not sponsor isolation.                             | Specified only.                                                 |
| Research site                   | A site id is not a tenant id. Evidence from site A must not be read as site B's evidence. | Specified only. The site identifier exists. The check does not. |

The server must supply the tenant id. `assertSameTenant` does not know which side came from the client. A future resolver that passes a payload tenant into both arguments would defeat the check. That misuse is a required review point, not something this function can detect.

## Negative checks that exist

- A study id is not a tenant id.
- `tnt_ab12cd34ef56` does not match `tnt_zzzzzzzzzzzz`.
- The mismatch error does not echo the identifier values.

## Negative checks that do not exist

- Two stored records in two installations.
- A request whose payload tenant differs from the server tenant.
- A site-scoped read inside one tenant.

Those wait for a development app and a store. They were not run.
