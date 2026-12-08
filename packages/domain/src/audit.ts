import { parseSiteId, parseTenantId } from "./identifiers.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * Application-level audit event. Appending to an array does not make history
 * tamper-proof. No hash chain is computed.
 */

const TOKEN = /^[a-z][a-z0-9_:-]{7,63}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export const auditOutcomes = [
  "applied",
  "duplicate",
  "conflict",
  "denied",
  "invalid_transition",
] as const;
export type AuditOutcome = (typeof auditOutcomes)[number];

export interface AuditEvent {
  readonly eventId: string;
  readonly tenantId: string;
  readonly siteId: string | null;
  readonly actorId: string;
  readonly commandId: string;
  readonly operation: string;
  readonly targetEntity: string;
  readonly previousVersion: number | null;
  readonly resultingVersion: number | null;
  readonly outcome: AuditOutcome;
  readonly reasonCode: string;
  readonly timestamp: string;
}

export interface AuditEventInput {
  readonly eventId: string;
  readonly tenantId: string;
  readonly siteId: string | null;
  readonly actorId: string;
  readonly commandId: string;
  readonly operation: string;
  readonly targetEntity: string;
  readonly previousVersion: number | null;
  readonly resultingVersion: number | null;
  readonly outcome: string;
  readonly reasonCode: string;
  readonly timestamp: string;
}

export function createAuditEvent(input: AuditEventInput): Result<AuditEvent> {
  if (
    !TOKEN.test(input.eventId) ||
    !TOKEN.test(input.actorId) ||
    !TOKEN.test(input.commandId) ||
    !TOKEN.test(input.operation) ||
    !TOKEN.test(input.targetEntity) ||
    !TOKEN.test(input.reasonCode)
  ) {
    return err("invalid_audit_event", "Audit identifiers must be synthetic tokens.");
  }

  if (!parseTenantId(input.tenantId).ok) {
    return err("invalid_audit_event", "The tenant identifier is not valid.");
  }

  if (input.siteId !== null && !parseSiteId(input.siteId).ok) {
    return err("invalid_audit_event", "The site identifier is not valid.");
  }

  if (!isVersion(input.previousVersion) || !isVersion(input.resultingVersion)) {
    return err("invalid_audit_event", "Versions must be non-negative integers or null.");
  }

  if (!(auditOutcomes as readonly string[]).includes(input.outcome)) {
    return err("invalid_audit_event", "The audit outcome is not recognized.");
  }

  if (!isUtcTimestamp(input.timestamp)) {
    return err(
      "invalid_audit_event",
      "The timestamp must be a real UTC instant supplied by the caller.",
    );
  }

  return ok({
    eventId: input.eventId,
    tenantId: input.tenantId,
    siteId: input.siteId,
    actorId: input.actorId,
    commandId: input.commandId,
    operation: input.operation,
    targetEntity: input.targetEntity,
    previousVersion: input.previousVersion,
    resultingVersion: input.resultingVersion,
    outcome: input.outcome as AuditOutcome,
    reasonCode: input.reasonCode,
    timestamp: input.timestamp,
  });
}

export function appendAuditEvent(
  log: readonly AuditEvent[],
  event: AuditEvent,
): readonly AuditEvent[] {
  return [...log, event];
}

function isVersion(value: number | null): boolean {
  return value === null || (Number.isInteger(value) && value >= 0);
}

function isUtcTimestamp(value: string): boolean {
  if (!TIMESTAMP.test(value)) {
    return false;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return false;
  }
  return `${parsed.toISOString().slice(0, 19)}Z` === value;
}
