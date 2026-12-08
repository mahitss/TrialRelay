import {
  isIdempotencyKey,
  isOperationalCode,
  parseAmendmentId,
  parseProtocolId,
  parseRecordId,
  parseSiteId,
  parseStudyId,
} from "@trialrelay/domain";

import type {
  ActivationRequest,
  AmendmentRequest,
  CreateStudyRequest,
  PlanRequest,
  RegisterAmendmentRequest,
  RegisterProtocolRequest,
  RegisterSiteRequest,
  ReviewEvidenceRequest,
  SubmitEvidenceRequest,
} from "./operational-service.ts";

/**
 * Untrusted request checks. These run before a transaction.
 * A request cannot name a tenant, actor, role, or permission.
 */

const MAX_PAGE_OFFSET = 10_000;
const MAX_PAGE_LIMIT = 100;
const MAX_OBLIGATIONS = 64;
const MAX_VERSION = 1_000_000;

const FORBIDDEN_IDENTITY = [
  "tenantId",
  "actorId",
  "actorType",
  "permissions",
  "reviewedBy",
  "createdBy",
] as const;

export type RequestCheck<T> = { readonly ok: true; readonly value: T } | { readonly ok: false };

export function parseCreateStudyRequest(input: unknown): RequestCheck<CreateStudyRequest> {
  const record = exact(input, ["code", "idempotencyKey"]);
  if (
    record === null ||
    !isOperationalCode(record["code"]) ||
    !isIdempotencyKey(record["idempotencyKey"])
  ) {
    return { ok: false };
  }
  return { ok: true, value: { code: record["code"], idempotencyKey: record["idempotencyKey"] } };
}

export function parseRegisterSiteRequest(input: unknown): RequestCheck<RegisterSiteRequest> {
  const record = exact(input, ["studyId", "code", "idempotencyKey"]);
  const studyId = record === null ? null : parseStudyId(record["studyId"]);
  if (
    record === null ||
    studyId === null ||
    !studyId.ok ||
    !isOperationalCode(record["code"]) ||
    !isIdempotencyKey(record["idempotencyKey"])
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    value: {
      studyId: studyId.value,
      code: record["code"],
      idempotencyKey: record["idempotencyKey"],
    },
  };
}

export function parseRegisterProtocolRequest(
  input: unknown,
): RequestCheck<RegisterProtocolRequest> {
  const record = exact(input, ["studyId", "label", "idempotencyKey"]);
  const studyId = record === null ? null : parseStudyId(record["studyId"]);
  if (
    record === null ||
    studyId === null ||
    !studyId.ok ||
    !isOperationalCode(record["label"]) ||
    !isIdempotencyKey(record["idempotencyKey"])
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    value: {
      studyId: studyId.value,
      label: record["label"],
      idempotencyKey: record["idempotencyKey"],
    },
  };
}

export function parseRegisterAmendmentRequest(
  input: unknown,
): RequestCheck<RegisterAmendmentRequest> {
  const record = exact(input, ["protocolId", "code", "idempotencyKey"]);
  const protocolId = record === null ? null : parseProtocolId(record["protocolId"]);
  if (
    record === null ||
    protocolId === null ||
    !protocolId.ok ||
    !isOperationalCode(record["code"]) ||
    !isIdempotencyKey(record["idempotencyKey"])
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    value: {
      protocolId: protocolId.value,
      code: record["code"],
      idempotencyKey: record["idempotencyKey"],
    },
  };
}

export function parsePlanRequest(input: unknown): RequestCheck<PlanRequest> {
  const record = exact(input, ["amendmentId", "obligations", "idempotencyKey"]);
  const amendmentId = record === null ? null : parseAmendmentId(record["amendmentId"]);
  const obligations = record === null ? null : obligationsOf(record["obligations"]);
  if (
    record === null ||
    amendmentId === null ||
    !amendmentId.ok ||
    obligations === null ||
    !isIdempotencyKey(record["idempotencyKey"])
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    value: {
      amendmentId: amendmentId.value,
      obligations,
      idempotencyKey: record["idempotencyKey"],
    },
  };
}

export function parseAmendmentRequest(input: unknown): RequestCheck<AmendmentRequest> {
  const record = exact(input, ["amendmentId", "idempotencyKey"]);
  const amendmentId = record === null ? null : parseAmendmentId(record["amendmentId"]);
  if (
    record === null ||
    amendmentId === null ||
    !amendmentId.ok ||
    !isIdempotencyKey(record["idempotencyKey"])
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    value: { amendmentId: amendmentId.value, idempotencyKey: record["idempotencyKey"] },
  };
}

export function parseSubmitEvidenceRequest(input: unknown): RequestCheck<SubmitEvidenceRequest> {
  const record = exact(input, ["taskId", "idempotencyKey"]);
  const taskId = record === null ? null : parseRecordId("task", record["taskId"]);
  if (
    record === null ||
    taskId === null ||
    !taskId.ok ||
    !isIdempotencyKey(record["idempotencyKey"])
  ) {
    return { ok: false };
  }
  return { ok: true, value: { taskId: taskId.value, idempotencyKey: record["idempotencyKey"] } };
}

export function parseReviewEvidenceRequest(
  input: unknown,
  requireReason: boolean,
): RequestCheck<ReviewEvidenceRequest> {
  const keys = requireReason
    ? ["evidenceId", "expectedVersion", "idempotencyKey", "reasonCode"]
    : ["evidenceId", "expectedVersion", "idempotencyKey"];
  const record = exact(input, keys);
  const evidenceId = record === null ? null : parseRecordId("evdn", record["evidenceId"]);
  if (
    record === null ||
    evidenceId === null ||
    !evidenceId.ok ||
    !boundedVersion(record["expectedVersion"]) ||
    !isIdempotencyKey(record["idempotencyKey"]) ||
    (requireReason && !isOperationalCode(record["reasonCode"]))
  ) {
    return { ok: false };
  }
  if (requireReason && isOperationalCode(record["reasonCode"])) {
    return {
      ok: true,
      value: {
        evidenceId: evidenceId.value,
        expectedVersion: record["expectedVersion"],
        idempotencyKey: record["idempotencyKey"],
        reasonCode: record["reasonCode"],
      },
    };
  }
  return {
    ok: true,
    value: {
      evidenceId: evidenceId.value,
      expectedVersion: record["expectedVersion"],
      idempotencyKey: record["idempotencyKey"],
    },
  };
}

export function parseActivationRequest(input: unknown): RequestCheck<ActivationRequest> {
  const record = exact(input, [
    "siteId",
    "amendmentId",
    "expectedSiteVersion",
    "idempotencyKey",
    "reasonCode",
  ]);
  const siteId = record === null ? null : parseSiteId(record["siteId"]);
  const amendmentId = record === null ? null : parseAmendmentId(record["amendmentId"]);
  if (
    record === null ||
    siteId === null ||
    amendmentId === null ||
    !siteId.ok ||
    !amendmentId.ok ||
    !boundedVersion(record["expectedSiteVersion"]) ||
    !isIdempotencyKey(record["idempotencyKey"]) ||
    !isOperationalCode(record["reasonCode"])
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    value: {
      siteId: siteId.value,
      amendmentId: amendmentId.value,
      expectedSiteVersion: record["expectedSiteVersion"],
      idempotencyKey: record["idempotencyKey"],
      reasonCode: record["reasonCode"],
    },
  };
}

export function parseStudyIdArgument(input: unknown): string | null {
  const parsed = parseStudyId(input);
  return parsed.ok ? parsed.value : null;
}

export function parseSiteAndAmendment(
  siteId: unknown,
  amendmentId: unknown,
): { siteId: string; amendmentId: string } | null {
  const site = parseSiteId(siteId);
  const amendment = parseAmendmentId(amendmentId);
  if (!site.ok || !amendment.ok) {
    return null;
  }
  return { siteId: site.value, amendmentId: amendment.value };
}

export function parsePage(
  offset: unknown,
  limit: unknown,
): { offset: number; limit: number } | null {
  if (
    typeof offset !== "number" ||
    typeof limit !== "number" ||
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(limit) ||
    offset < 0 ||
    offset > MAX_PAGE_OFFSET ||
    limit < 1 ||
    limit > MAX_PAGE_LIMIT
  ) {
    return null;
  }
  return { offset, limit };
}

export function carriesClientIdentity(input: unknown): boolean {
  if (!isRecord(input)) {
    return false;
  }
  return FORBIDDEN_IDENTITY.some((key) => Object.prototype.hasOwnProperty.call(input, key));
}

function obligationsOf(value: unknown): { code: string; mandatory: boolean }[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_OBLIGATIONS) {
    return null;
  }
  const seen = new Set<string>();
  const obligations: { code: string; mandatory: boolean }[] = [];
  for (const item of value) {
    if (!isRecord(item) || !sameKeys(item, ["code", "mandatory"])) {
      return null;
    }
    if (
      !isOperationalCode(item["code"]) ||
      typeof item["mandatory"] !== "boolean" ||
      seen.has(item["code"])
    ) {
      return null;
    }
    seen.add(item["code"]);
    obligations.push({ code: item["code"], mandatory: item["mandatory"] });
  }
  return obligations;
}

function boundedVersion(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_VERSION
  );
}

function exact(input: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!isRecord(input) || !sameKeys(input, keys)) {
    return null;
  }
  return input;
}

function sameKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
