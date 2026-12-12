# Tenant and authorization matrix

Reviewed from `OperationalService` on 2026-12-11. Every method takes `TrustedExecutionContext`. None of these methods read actor or tenant from the request body. `carriesClientIdentity` rejects those fields before a mutation.

| Operation             | Permission         | Site scope              | Mutates | Audit       | Expected version         | Idempotency |
| --------------------- | ------------------ | ----------------------- | ------- | ----------- | ------------------------ | ----------- |
| createStudy           | study:create       | none                    | yes     | yes         | no                       | yes         |
| registerSite          | site:register      | none                    | yes     | yes         | no                       | yes         |
| registerProtocol      | protocol:register  | none                    | yes     | yes         | no                       | yes         |
| registerAmendment     | amendment:register | none                    | yes     | yes         | no                       | yes         |
| createObligationPlan  | plan:write         | none                    | yes     | yes         | no                       | yes         |
| approveObligationPlan | plan:approve       | none                    | yes     | yes         | no                       | yes         |
| generateSiteTasks     | task:generate      | none                    | yes     | yes         | no                       | yes         |
| submitEvidence        | evidence:submit    | task site               | yes     | yes         | current evidence version | yes         |
| acceptEvidence        | evidence:accept    | evidence site           | yes     | yes         | yes                      | yes         |
| rejectEvidence        | evidence:reject    | evidence site           | yes     | yes         | yes                      | yes         |
| evaluateSiteReadiness | site:read          | context site must match | no      | denial only | no                       | no          |
| activateSite          | site:activate      | site                    | yes     | yes         | site version             | yes         |
| declineSiteActivation | site:activate      | site                    | yes     | yes         | site version             | yes         |
| listStudies           | study:read         | none                    | no      | no          | no                       | no          |
| getStudyOverview      | study:read         | none                    | no      | denial only | no                       | no          |
| describePortfolio     | study:read         | none                    | no      | no          | no                       | no          |
| getStudyWorkspace     | study:read         | none                    | no      | denial only | no                       | no          |
| listAmendments        | study:read         | none                    | no      | no          | no                       | no          |
| getAmendmentStatus    | study:read         | none                    | no      | denial only | no                       | no          |
| getAuditHistory       | study:read         | none                    | no      | no          | no                       | no          |
| getSiteExecution      | site:read          | context site must match | no      | denial only | no                       | no          |

Human-only permissions are the mutating ones in `authorization.ts`. AI and system actors fail those checks. A contributor does not have `site:activate`. Queries look up ids with the context tenant. A foreign id is `not_found`. Activation calls `readinessFor` inside the same transaction.

Review notes:

- Study and site code uniqueness is now an application check. It is not a separate storage constraint on the JSON file.
- Idempotency is authorized before the stored result is returned.
- The demo provider is the only runtime context builder, and it is refused outside demo mode.
- No service method writes the store except through `transact`.
