import type {
  ActivationDecision,
  AuditEvent,
  EvidenceState,
  PlanStatus,
  ReadinessOutcome,
  SiteStatus,
  StudyStatus,
} from "@trialrelay/domain";

import { emptyAuditIntegrity, type AuditIntegrity } from "./audit-integrity.ts";

export interface StudyRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly code: string;
  readonly status: StudyStatus;
  readonly version: number;
  readonly createdBy: string;
}

export interface SiteRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly studyId: string;
  readonly code: string;
  readonly status: SiteStatus;
  readonly version: number;
}

export interface ProtocolRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly studyId: string;
  readonly label: string;
  readonly version: number;
}

export interface AmendmentRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly studyId: string;
  readonly protocolId: string;
  readonly code: string;
  readonly version: number;
}

export interface ObligationInput {
  readonly code: string;
  readonly mandatory: boolean;
}

export interface PlanRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly amendmentId: string;
  readonly status: PlanStatus;
  readonly obligations: readonly ObligationInput[];
  readonly version: number;
  readonly approvedBy: string | null;
}

export interface TaskRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly studyId: string;
  readonly siteId: string;
  readonly amendmentId: string;
  readonly obligationCode: string;
  readonly version: number;
}

export interface EvidenceRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly siteId: string;
  readonly taskId: string;
  readonly state: EvidenceState;
  readonly version: number;
  readonly submittedBy: string | null;
  readonly reviewedBy: string | null;
  readonly rejectionReason: string | null;
}

export interface ActivationRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly studyId: string;
  readonly siteId: string;
  readonly amendmentId: string;
  readonly decision: ActivationDecision;
  readonly readiness: ReadinessOutcome;
  readonly actorId: string;
  readonly reasonCode: string;
  readonly version: number;
  readonly createdAt: string;
}

export interface IdempotencyRecord {
  readonly key: string;
  readonly tenantId: string;
  readonly actorId: string;
  readonly commandType: string;
  readonly fingerprint: string;
  readonly outcome: string;
  readonly entityId: string | null;
  readonly correlationId: string;
  readonly createdAt: string;
}

export interface OperationalState {
  sequences: Record<string, number>;
  studies: StudyRecord[];
  sites: SiteRecord[];
  protocols: ProtocolRecord[];
  amendments: AmendmentRecord[];
  plans: PlanRecord[];
  tasks: TaskRecord[];
  evidence: EvidenceRecord[];
  activations: ActivationRecord[];
  audits: AuditEvent[];
  auditIntegrity: AuditIntegrity;
  idempotency: IdempotencyRecord[];
}

export function emptyOperationalState(): OperationalState {
  return {
    sequences: {},
    studies: [],
    sites: [],
    protocols: [],
    amendments: [],
    plans: [],
    tasks: [],
    evidence: [],
    activations: [],
    audits: [],
    auditIntegrity: emptyAuditIntegrity(),
    idempotency: [],
  };
}
