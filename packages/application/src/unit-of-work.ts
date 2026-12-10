import type { AuditEvent } from "@trialrelay/domain";

import type {
  ActivationRecord,
  AmendmentRecord,
  EvidenceRecord,
  IdempotencyRecord,
  PlanRecord,
  ProtocolRecord,
  SiteRecord,
  StudyRecord,
  TaskRecord,
} from "./records.ts";

export interface UnitOfWork {
  nextId(prefix: string): string;
  findIdempotency(tenantId: string, key: string): IdempotencyRecord | null;
  saveIdempotency(record: IdempotencyRecord): void;
  appendAudit(event: AuditEvent): void;
  listAudits(tenantId: string, offset: number, limit: number): readonly AuditEvent[];
  findStudy(tenantId: string, id: string): StudyRecord | null;
  listStudies(tenantId: string): readonly StudyRecord[];
  listSites(tenantId: string, studyId: string): readonly SiteRecord[];
  findSite(tenantId: string, id: string): SiteRecord | null;
  insertStudy(record: StudyRecord): void;
  insertSite(record: SiteRecord): void;
  saveSite(record: SiteRecord): void;
  findProtocol(tenantId: string, id: string): ProtocolRecord | null;
  listProtocols(tenantId: string, studyId: string): readonly ProtocolRecord[];
  insertProtocol(record: ProtocolRecord): void;
  findAmendment(tenantId: string, id: string): AmendmentRecord | null;
  listAmendments(tenantId: string): readonly AmendmentRecord[];
  insertAmendment(record: AmendmentRecord): void;
  findPlan(tenantId: string, amendmentId: string): PlanRecord | null;
  insertPlan(record: PlanRecord): void;
  savePlan(record: PlanRecord): void;
  findTask(tenantId: string, id: string): TaskRecord | null;
  findTaskByKey(
    tenantId: string,
    siteId: string,
    amendmentId: string,
    code: string,
  ): TaskRecord | null;
  listTasks(tenantId: string, siteId: string, amendmentId: string): readonly TaskRecord[];
  insertTask(record: TaskRecord): void;
  findEvidence(tenantId: string, id: string): EvidenceRecord | null;
  findEvidenceForTask(tenantId: string, taskId: string): EvidenceRecord | null;
  insertEvidence(record: EvidenceRecord): void;
  saveEvidence(record: EvidenceRecord): void;
  latestActivation(tenantId: string, siteId: string, amendmentId: string): ActivationRecord | null;
  insertActivation(record: ActivationRecord): void;
}

export interface OperationalDatabase {
  transact<T>(work: (tx: UnitOfWork) => Promise<T> | T): Promise<T>;
}
