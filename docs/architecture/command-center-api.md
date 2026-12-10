# Command center API

Status: local synthetic demo. Not a public production API and not a Forge resolver.

The server binds to `127.0.0.1`. Every `/api` request resolves the fixture on the server. JSON bodies must be objects. `actorId`, `tenantId`, `permissions`, `actorType`, and `reviewedBy` are rejected. Other unknown fields are rejected by the application DTO parsers.

| Method | Path                             | Purpose                                                                         |
| ------ | -------------------------------- | ------------------------------------------------------------------------------- |
| GET    | `/api/session`                   | Demo mode, fixture, server-derived study, site, and amendment ids.              |
| GET    | `/api/portfolio`                 | Derived study counts. Requires `study:read`.                                    |
| GET    | `/api/study?studyId=`            | Study, sites, protocols, amendments, and plans.                                 |
| GET    | `/api/site?siteId=&amendmentId=` | Tasks, evidence, obligations, and the latest activation for the fixture's site. |
| GET    | `/api/audit`                     | Tenant audit page. Requires `study:read`.                                       |
| POST   | `/api/evidence/submit`           | Submit evidence for a task.                                                     |
| POST   | `/api/evidence/accept`           | Accept submitted evidence.                                                      |
| POST   | `/api/evidence/reject`           | Reject submitted evidence with `reasonCode`.                                    |
| POST   | `/api/readiness`                 | Recompute readiness. The body cannot set the outcome.                           |
| POST   | `/api/activation`                | Activate when readiness and the human activation authority allow it.            |
| POST   | `/api/demo/reset`                | Delete and reseed only the configured demo file.                                |

Public error codes: `validation_failed`, `not_found`, `tenant_mismatch`, `site_mismatch`, `permission_denied`, `readiness_blocked`, `version_conflict`, `idempotency_conflict`, `invalid_transition`, `persistence_failure`, `recovery_required`.

Responses do not include stack traces or filesystem paths. A corrupt demo file blocks startup and is not replaced with an empty store.
