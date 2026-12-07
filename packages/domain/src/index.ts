export { decideActivation } from "./activation.ts";
export type {
  ActivationDecision,
  ActivationRequest,
  ActivationRuling,
  ActorKind,
} from "./activation.ts";

export { applyEvidenceOperation, evidenceSatisfiesObligation } from "./evidence.ts";
export type { EvidenceOperation, EvidenceState } from "./evidence.ts";
export { evidenceOperations, evidenceStates } from "./evidence.ts";

export {
  assertSameTenant,
  parseAmendmentId,
  parseIdentifier,
  parseProtocolId,
  parseSiteId,
  parseStudyId,
  parseTenantId,
} from "./identifiers.ts";
export type {
  AmendmentId,
  IdentifierFor,
  IdentifierKind,
  ProtocolId,
  SiteId,
  StudyId,
  TenantId,
} from "./identifiers.ts";
export { identifierPrefixes } from "./identifiers.ts";

export { evaluateReadiness } from "./readiness.ts";
export type {
  ReadinessBlocker,
  ReadinessOutcome,
  ReadinessReport,
  RequirementAssessmentInput,
  RequirementState,
} from "./readiness.ts";
export { requirementStates } from "./readiness.ts";

export { err, ok } from "./result.ts";
export type { DomainFailure, Result } from "./result.ts";
