import { isPersistedIdempotencyRecord } from "@trialrelay/application";
import {
  createAuditEvent,
  identifierPrefixes,
  isActivationDecision,
  isOperationalCode,
  isPlanStatus,
  isReadinessOutcome,
  isSiteStatus,
  isStoredEvidenceState,
  isStudyStatus,
  isSyntheticToken,
  isUtcInstant,
  parseAmendmentId,
  parseProtocolId,
  parseRecordId,
  parseSiteId,
  parseStudyId,
  parseTenantId,
  recordIdPrefixes,
  type RecordIdPrefix,
} from "@trialrelay/domain";

import type { DatabaseSync } from "node:sqlite";

/**
 * Checks stored values against the domain parsers and the operational state loader.
 * It does not invent a second identifier grammar or a second status list.
 * A passing result is not a foreign-key result and is not an audit-chain result.
 */

const SEQUENCE_PREFIXES = new Set<string>([
  identifierPrefixes.study,
  identifierPrefixes.site,
  identifierPrefixes.protocol,
  identifierPrefixes.amendment,
  ...recordIdPrefixes,
]);

export function hasSemanticViolation(db: DatabaseSync): boolean {
  return !(
    tableValid(
      db,
      "SELECT id, tenant_id, code, status, version, created_by FROM studies",
      studyRow,
    ) &&
    tableValid(db, "SELECT id, tenant_id, study_id, code, status, version FROM sites", siteRow) &&
    tableValid(db, "SELECT id, tenant_id, study_id, label, version FROM protocols", protocolRow) &&
    tableValid(
      db,
      "SELECT id, tenant_id, study_id, protocol_id, code, version FROM amendments",
      amendmentRow,
    ) &&
    tableValid(
      db,
      "SELECT id, tenant_id, amendment_id, status, version, approved_by FROM plans",
      planRow,
    ) &&
    tableValid(
      db,
      "SELECT plan_id, tenant_id, position, code, mandatory FROM plan_obligations",
      obligationRow,
    ) &&
    tableValid(
      db,
      "SELECT id, tenant_id, study_id, site_id, amendment_id, obligation_code, version FROM tasks",
      taskRow,
    ) &&
    tableValid(
      db,
      `SELECT id, tenant_id, site_id, task_id, state, version, submitted_by, reviewed_by, rejection_reason
       FROM evidence`,
      evidenceRow,
    ) &&
    tableValid(
      db,
      `SELECT id, tenant_id, study_id, site_id, amendment_id, decision, readiness, actor_id,
              reason_code, version, created_at
       FROM activations`,
      activationRow,
    ) &&
    tableValid(
      db,
      `SELECT tenant_id, key, actor_id, command_type, fingerprint, outcome, entity_id,
              correlation_id, created_at
       FROM idempotency`,
      idempotencyRow,
    ) &&
    tableValid(
      db,
      `SELECT event_id, tenant_id, site_id, actor_id, command_id, operation, target_entity,
              previous_version, resulting_version, outcome, reason_code, timestamp
       FROM audits`,
      auditRow,
    ) &&
    tableValid(db, "SELECT prefix, value FROM sequences", sequenceRow)
  );
}

function tableValid(
  db: DatabaseSync,
  sql: string,
  accept: (row: Record<string, unknown>) => boolean,
): boolean {
  for (const row of db.prepare(sql).all()) {
    if (!accept(asRecord(row))) {
      return false;
    }
  }
  return true;
}

function studyRow(row: Record<string, unknown>): boolean {
  return (
    parseStudyId(row["id"]).ok &&
    parseTenantId(row["tenant_id"]).ok &&
    isOperationalCode(row["code"]) &&
    isStudyStatus(row["status"]) &&
    positiveVersion(row["version"]) &&
    isSyntheticToken(row["created_by"])
  );
}

function siteRow(row: Record<string, unknown>): boolean {
  return (
    parseSiteId(row["id"]).ok &&
    parseTenantId(row["tenant_id"]).ok &&
    parseStudyId(row["study_id"]).ok &&
    isOperationalCode(row["code"]) &&
    isSiteStatus(row["status"]) &&
    positiveVersion(row["version"])
  );
}

function protocolRow(row: Record<string, unknown>): boolean {
  return (
    parseProtocolId(row["id"]).ok &&
    parseTenantId(row["tenant_id"]).ok &&
    parseStudyId(row["study_id"]).ok &&
    isOperationalCode(row["label"]) &&
    positiveVersion(row["version"])
  );
}

function amendmentRow(row: Record<string, unknown>): boolean {
  return (
    parseAmendmentId(row["id"]).ok &&
    parseTenantId(row["tenant_id"]).ok &&
    parseStudyId(row["study_id"]).ok &&
    parseProtocolId(row["protocol_id"]).ok &&
    isOperationalCode(row["code"]) &&
    positiveVersion(row["version"])
  );
}

function planRow(row: Record<string, unknown>): boolean {
  const approvedBy = row["approved_by"];
  return (
    recordId("plan", row["id"]) &&
    parseTenantId(row["tenant_id"]).ok &&
    parseAmendmentId(row["amendment_id"]).ok &&
    isPlanStatus(row["status"]) &&
    positiveVersion(row["version"]) &&
    (approvedBy === null || isSyntheticToken(approvedBy)) &&
    (row["status"] !== "approved" || isSyntheticToken(approvedBy))
  );
}

function obligationRow(row: Record<string, unknown>): boolean {
  return (
    recordId("plan", row["plan_id"]) &&
    parseTenantId(row["tenant_id"]).ok &&
    nonNegativeInteger(row["position"]) &&
    isOperationalCode(row["code"]) &&
    (row["mandatory"] === 0 || row["mandatory"] === 1)
  );
}

function taskRow(row: Record<string, unknown>): boolean {
  return (
    recordId("task", row["id"]) &&
    parseTenantId(row["tenant_id"]).ok &&
    parseStudyId(row["study_id"]).ok &&
    parseSiteId(row["site_id"]).ok &&
    parseAmendmentId(row["amendment_id"]).ok &&
    isOperationalCode(row["obligation_code"]) &&
    positiveVersion(row["version"])
  );
}

function evidenceRow(row: Record<string, unknown>): boolean {
  const state = row["state"];
  const reviewedBy = row["reviewed_by"];
  const rejectionReason = row["rejection_reason"];
  const reviewed = state === "accepted" || state === "rejected";
  return (
    recordId("evdn", row["id"]) &&
    parseTenantId(row["tenant_id"]).ok &&
    parseSiteId(row["site_id"]).ok &&
    recordId("task", row["task_id"]) &&
    isStoredEvidenceState(state) &&
    positiveVersion(row["version"]) &&
    isSyntheticToken(row["submitted_by"]) &&
    ((reviewed && isSyntheticToken(reviewedBy)) || (!reviewed && reviewedBy === null)) &&
    ((state === "rejected" && isOperationalCode(rejectionReason)) ||
      (state !== "rejected" && rejectionReason === null))
  );
}

function activationRow(row: Record<string, unknown>): boolean {
  return (
    recordId("actv", row["id"]) &&
    parseTenantId(row["tenant_id"]).ok &&
    parseStudyId(row["study_id"]).ok &&
    parseSiteId(row["site_id"]).ok &&
    parseAmendmentId(row["amendment_id"]).ok &&
    isActivationDecision(row["decision"]) &&
    isReadinessOutcome(row["readiness"]) &&
    isSyntheticToken(row["actor_id"]) &&
    isOperationalCode(row["reason_code"]) &&
    positiveVersion(row["version"]) &&
    isUtcInstant(row["created_at"])
  );
}

function idempotencyRow(row: Record<string, unknown>): boolean {
  return isPersistedIdempotencyRecord({
    key: row["key"],
    tenantId: row["tenant_id"],
    actorId: row["actor_id"],
    commandType: row["command_type"],
    fingerprint: row["fingerprint"],
    outcome: row["outcome"],
    entityId: row["entity_id"],
    correlationId: row["correlation_id"],
    createdAt: row["created_at"],
  });
}

function auditRow(row: Record<string, unknown>): boolean {
  const eventId = row["event_id"];
  const tenantId = row["tenant_id"];
  const siteId = row["site_id"];
  const actorId = row["actor_id"];
  const commandId = row["command_id"];
  const operation = row["operation"];
  const targetEntity = row["target_entity"];
  const outcome = row["outcome"];
  const reasonCode = row["reason_code"];
  const timestamp = row["timestamp"];
  const previousVersion = versionOrNull(row["previous_version"]);
  const resultingVersion = versionOrNull(row["resulting_version"]);
  if (
    !recordId("evt", eventId) ||
    previousVersion === undefined ||
    resultingVersion === undefined ||
    typeof eventId !== "string" ||
    typeof tenantId !== "string" ||
    typeof actorId !== "string" ||
    typeof commandId !== "string" ||
    typeof operation !== "string" ||
    typeof targetEntity !== "string" ||
    typeof outcome !== "string" ||
    typeof reasonCode !== "string" ||
    typeof timestamp !== "string" ||
    !(siteId === null || typeof siteId === "string")
  ) {
    return false;
  }
  return createAuditEvent({
    eventId,
    tenantId,
    siteId,
    actorId,
    commandId,
    operation,
    targetEntity,
    previousVersion,
    resultingVersion,
    outcome,
    reasonCode,
    timestamp,
  }).ok;
}

function sequenceRow(row: Record<string, unknown>): boolean {
  return (
    typeof row["prefix"] === "string" &&
    SEQUENCE_PREFIXES.has(row["prefix"]) &&
    nonNegativeInteger(row["value"])
  );
}

function recordId(prefix: RecordIdPrefix, value: unknown): boolean {
  return parseRecordId(prefix, value).ok;
}

function positiveVersion(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function nonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function versionOrNull(value: unknown): number | null | undefined {
  if (value === null) {
    return null;
  }
  if (nonNegativeInteger(value)) {
    return value;
  }
  return undefined;
}

function asRecord(row: unknown): Record<string, unknown> {
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    throw new Error("sqlite_validation_defect");
  }
  return row as Record<string, unknown>;
}
