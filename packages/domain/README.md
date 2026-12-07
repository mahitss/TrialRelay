# @trialrelay/domain

Pure functions for the M001 domain foundation:

- Opaque identifiers for a tenant, study, site, protocol, and amendment.
- Tenant equality check.
- Deterministic readiness evaluation that fails closed, including mandatory waivers with no validated waiver record.
- Separate evidence submission, acceptance, and rejection transitions.
- Human-only activation rulings.

The package has no Forge SDK and no I/O. It does not authenticate callers. Server-side authorization has to wrap these functions before any mutation exists.

Identifiers and requirement keys are operational tokens. They must not contain participant or patient data.
