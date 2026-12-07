# Security

## Reporting

Report suspected vulnerabilities through GitHub private vulnerability reporting:

https://github.com/mahitss/TrialRelay/security/advisories/new

Do not open a public issue that includes exploit detail, tokens, or unpublished study operations. Include the affected commit, the impact, and a reproduction that uses synthetic data.

Please allow time for a fix before any public disclosure. This project does not operate a paid bounty program.

## Sensitive data

TrialRelay development and tests use synthetic data only.

Do not commit:

- Participant, patient, or site-staff identifiers from a real study.
- Clinical, ethics, or regulatory documents from a real study.
- API keys, Forge credentials, Atlassian API tokens, private keys, or `.env` files.
- A Forge `app.id` copied from a live app unless a later milestone explicitly decides that public registration metadata belongs in git. M001 stores none.

Identifiers in `@trialrelay/domain` are opaque tokens. Requirement keys are short operational codes. Neither is a place for names, contact details, or medical record numbers.

## Security boundaries

These boundaries are requirements. M001 implements only the pure policy fragments called out below.

- Every future mutation is authorized on the server. User-interface checks are not the boundary. Forge resolver type definitions are a compile-time aid, not a security control. Atlassian documents that type-safe resolver definitions do not stop a caller who bypasses the type system.
- Tenant isolation is mandatory. Forge hosted storage, when used, is partitioned by app installation. That partition is not a substitute for an explicit tenant key if more than one sponsor or study tenant can appear in the same Atlassian site. See the [threat model](docs/security/threat-model.md).
- Unknown mandatory readiness fails closed. The pure function `evaluateReadiness` implements that rule and does not authenticate who supplied the assessment.
- A mandatory `waived` state also fails closed. The function does not accept a client-supplied actor or waiver record as proof that the waiver was validated.
- Evidence submission and evidence acceptance are separate operations. `applyEvidenceOperation` rejects acceptance from any state other than `submitted`.
- AI cannot accept evidence or activate a site. `decideActivation` denies `ai` and `system` actors. The function trusts the actor kind it is given. A future resolver must derive that kind from the platform principal. A client-supplied actor field is not proof.
- A human activation still requires readiness `ready`. Decline is a human decision and does not mark a site activated.
- Secrets are not a configuration feature of M001. CI has no secret inputs and no deployment environment.

## What this document does not claim

TrialRelay does not claim HIPAA, GDPR, GxP, 21 CFR Part 11, or Atlassian security-program conformance. Forge storage, audit, and tenancy properties that were not read from current Atlassian documentation are listed as unverified in the architecture overview and threat model.
