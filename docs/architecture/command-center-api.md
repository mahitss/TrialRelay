# Command center API

Status: local synthetic demo. Not a public production API and not a Forge resolver.

The server binds to `127.0.0.1` only. `POST /api/demo/session` creates a synthetic session from a catalog key and sets an `HttpOnly` `SameSite=Strict` cookie. Later requests use that cookie. Mutations also send `Origin: http://127.0.0.1:<port>` and `X-CSRF-Token`. `X-Demo-Fixture` is not accepted. JSON bodies must be objects of at most 16 KiB. Identity fields and unknown DTO fields are rejected.

Public codes include `validation_failed`, `payload_too_large`, `unsupported_media_type`, `not_found`, `method_not_allowed`, `permission_denied`, `csrf_failed`, `session_expired`, `session_invalid`, `tenant_mismatch`, `site_mismatch`, `readiness_blocked`, `version_conflict`, `idempotency_conflict`, `invalid_transition`, `persistence_failure`, `recovery_required`, and `internal_error`. Every JSON response includes `correlationId`.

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
