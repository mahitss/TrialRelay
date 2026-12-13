import {
  type EvidenceState,
  isActivationDecision,
  isIdempotencyKey,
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
  type AuditEvent,
} from "@trialrelay/domain";

import { emptyAuditIntegrity, verifyAuditChain, type AuditIntegrity } from "./audit-integrity.ts";
import { isCanonicalFingerprint } from "./fingerprint.ts";
import type {
  ActivationRecord,
  AmendmentRecord,
  EvidenceRecord,
  IdempotencyRecord,
  OperationalState,
  PlanRecord,
  ProtocolRecord,
  SiteRecord,
  StudyRecord,
  TaskRecord,
} from "./records.ts";

/**
 * Local operational limits. Chosen so a single-process validation pass stays
 * within a small number of indexed scans. These are not production capacity claims.
 */
export const OPERATIONAL_LIMITS = {
  studies: 500,
  sites: 2_000,
  protocols: 500,
  amendments: 500,
  plans: 500,
  tasks: 4_000,
  evidence: 4_000,
  activations: 2_000,
  audits: 8_000,
  idempotency: 8_000,
  obligationsPerPlan: 64,
  fingerprintLength: 4_096,
  maxIssues: 40,
} as const;

const SEQUENCE_PREFIXES = [
  "stdy",
  "site",
  "ptcl",
  "amnd",
  "plan",
  "task",
  "evdn",
  "actv",
  "evt",
  "cmd",
] as const;

const COMMAND_ENTITY = {
  "study:create": "studies",
  "site:register": "sites",
  "protocol:register": "protocols",
  "amendment:register": "amendments",
  "plan:write": "plans",
  "plan:approve": "plans",
  "task:generate": "amendments",
  "evidence:submit": "evidence",
  "evidence:accept": "evidence",
  "evidence:reject": "evidence",
  "site:activate": "activations",
} as const;

export interface StateValidationIssue {
  readonly code: string;
  readonly collection: string;
  readonly recordId: string | null;
  readonly path: string;
  readonly message: string;
}

export type StateValidation =
  | { readonly ok: true; readonly value: OperationalState }
  | { readonly ok: false; readonly issues: readonly StateValidationIssue[] };

export function validateOperationalState(input: unknown): StateValidation {
  const issues: StateValidationIssue[] = [];
  const fail = (
    code: string,
    collection: string,
    recordId: string | null,
    path: string,
    message: string,
  ): void => {
    if (issues.length < OPERATIONAL_LIMITS.maxIssues) {
      issues.push({ code, collection, recordId, path, message });
    }
  };
  if (!isRecord(input)) {
    fail("invalid_state", "state", null, "$", "Operational state must be an object.");
    return { ok: false, issues };
  }
  const keys = Object.keys(input);
  const expected = [
    "sequences",
    "studies",
    "sites",
    "protocols",
    "amendments",
    "plans",
    "tasks",
    "evidence",
    "activations",
    "audits",
    "auditIntegrity",
    "idempotency",
  ];
  for (const key of keys) {
    if (!expected.includes(key)) {
      fail("unknown_field", "state", null, key, "The state contains an unknown field.");
    }
  }
  const studies = readStudies(input["studies"], fail);
  const sites = readSites(input["sites"], fail);
  const protocols = readProtocols(input["protocols"], fail);
  const amendments = readAmendments(input["amendments"], fail);
  const plans = readPlans(input["plans"], fail);
  const tasks = readTasks(input["tasks"], fail);
  const evidence = readEvidence(input["evidence"], fail);
  const activations = readActivations(input["activations"], fail);
  const audits = readAudits(input["audits"], fail);
  const auditIntegrity = readAuditIntegrity(input["auditIntegrity"], audits, fail);
  const idempotency = readIdempotency(input["idempotency"], fail);
  const sequences = readSequences(input["sequences"], fail);
  relate(
    studies,
    sites,
    protocols,
    amendments,
    plans,
    tasks,
    evidence,
    activations,
    idempotency,
    fail,
  );
  checkSequences(
    sequences,
    { studies, sites, protocols, amendments, plans, tasks, evidence, activations, audits },
    fail,
  );
  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    value: {
      sequences,
      studies,
      sites,
      protocols,
      amendments,
      plans,
      tasks,
      evidence,
      activations,
      audits,
      auditIntegrity,
      idempotency,
    },
  };
}

function index<T extends { id: string }>(records: readonly T[]): Map<string, T> {
  return new Map(records.map((record) => [record.id, record]));
}

function relate(
  studies: readonly StudyRecord[],
  sites: readonly SiteRecord[],
  protocols: readonly ProtocolRecord[],
  amendments: readonly AmendmentRecord[],
  plans: readonly PlanRecord[],
  tasks: readonly TaskRecord[],
  evidence: readonly EvidenceRecord[],
  activations: readonly ActivationRecord[],
  idempotency: readonly IdempotencyRecord[],
  fail: IssueWriter,
): void {
  const studyById = index(studies);
  const siteById = index(sites);
  const protocolById = index(protocols);
  const amendmentById = index(amendments);
  const planById = index(plans);
  const taskById = index(tasks);
  const evidenceById = index(evidence);
  const activationById = index(activations);
  const studyCodes = new Set<string>();
  for (const study of studies) {
    const codeKey = `${study.tenantId}\u0000${study.code}`;
    if (studyCodes.has(codeKey)) {
      fail("duplicate_natural_key", "studies", study.id, "code", "Study code is already used.");
    }
    studyCodes.add(codeKey);
  }
  const siteCodes = new Set<string>();
  for (const site of sites) {
    const study = studyById.get(site.studyId);
    if (study === undefined || study.tenantId !== site.tenantId) {
      fail("broken_reference", "sites", site.id, "studyId", "Site study ownership does not match.");
    }
    const codeKey = `${site.tenantId}\u0000${site.studyId}\u0000${site.code}`;
    if (siteCodes.has(codeKey)) {
      fail("duplicate_natural_key", "sites", site.id, "code", "Site code is already used.");
    }
    siteCodes.add(codeKey);
  }
  for (const protocol of protocols) {
    const study = studyById.get(protocol.studyId);
    if (study === undefined || study.tenantId !== protocol.tenantId) {
      fail(
        "broken_reference",
        "protocols",
        protocol.id,
        "studyId",
        "Protocol study ownership does not match.",
      );
    }
  }
  for (const amendment of amendments) {
    const protocol = protocolById.get(amendment.protocolId);
    if (
      protocol === undefined ||
      protocol.tenantId !== amendment.tenantId ||
      protocol.studyId !== amendment.studyId
    ) {
      fail(
        "broken_reference",
        "amendments",
        amendment.id,
        "protocolId",
        "Amendment protocol ownership does not match.",
      );
    }
  }
  const planKeys = new Set<string>();
  for (const plan of plans) {
    const amendment = amendmentById.get(plan.amendmentId);
    if (amendment === undefined || amendment.tenantId !== plan.tenantId) {
      fail(
        "broken_reference",
        "plans",
        plan.id,
        "amendmentId",
        "Plan amendment ownership does not match.",
      );
    }
    const key = `${plan.tenantId}\u0000${plan.amendmentId}`;
    if (planKeys.has(key)) {
      fail("duplicate_natural_key", "plans", plan.id, "amendmentId", "A plan already exists.");
    }
    planKeys.add(key);
  }
  const taskKeys = new Set<string>();
  for (const task of tasks) {
    const site = siteById.get(task.siteId);
    const amendment = amendmentById.get(task.amendmentId);
    if (
      site === undefined ||
      amendment === undefined ||
      site.tenantId !== task.tenantId ||
      amendment.tenantId !== task.tenantId ||
      site.studyId !== task.studyId ||
      amendment.studyId !== task.studyId
    ) {
      fail("broken_reference", "tasks", task.id, "siteId", "Task ownership does not match.");
    }
    const key = `${task.tenantId}\u0000${task.siteId}\u0000${task.amendmentId}\u0000${task.obligationCode}`;
    if (taskKeys.has(key)) {
      fail(
        "duplicate_natural_key",
        "tasks",
        task.id,
        "obligationCode",
        "Task key is already used.",
      );
    }
    taskKeys.add(key);
  }
  const evidenceKeys = new Set<string>();
  for (const item of evidence) {
    const task = taskById.get(item.taskId);
    if (task === undefined || task.tenantId !== item.tenantId || task.siteId !== item.siteId) {
      fail(
        "broken_reference",
        "evidence",
        item.id,
        "taskId",
        "Evidence task ownership does not match.",
      );
    }
    const key = `${item.tenantId}\u0000${item.taskId}`;
    if (evidenceKeys.has(key)) {
      fail(
        "duplicate_natural_key",
        "evidence",
        item.id,
        "taskId",
        "Evidence already exists for the task.",
      );
    }
    evidenceKeys.add(key);
  }
  const activationKeys = new Set<string>();
  for (const activation of activations) {
    const site = siteById.get(activation.siteId);
    const amendment = amendmentById.get(activation.amendmentId);
    if (
      site === undefined ||
      amendment === undefined ||
      site.tenantId !== activation.tenantId ||
      amendment.tenantId !== activation.tenantId ||
      site.studyId !== activation.studyId ||
      amendment.studyId !== activation.studyId
    ) {
      fail(
        "broken_reference",
        "activations",
        activation.id,
        "siteId",
        "Activation ownership does not match.",
      );
    }
    const key = `${activation.tenantId}\u0000${activation.siteId}\u0000${activation.amendmentId}`;
    if (activationKeys.has(key)) {
      fail(
        "duplicate_natural_key",
        "activations",
        activation.id,
        "amendmentId",
        "An activation decision already exists for this site and amendment.",
      );
    }
    activationKeys.add(key);
  }
  const entities = {
    studies: studyById,
    sites: siteById,
    protocols: protocolById,
    amendments: amendmentById,
    plans: planById,
    tasks: taskById,
    evidence: evidenceById,
    activations: activationById,
  };
  for (const record of idempotency) {
    const collection = COMMAND_ENTITY[record.commandType as keyof typeof COMMAND_ENTITY];
    const entity = entities[collection].get(record.entityId ?? "");
    if (entity === undefined || entity.tenantId !== record.tenantId) {
      fail(
        "broken_reference",
        "idempotency",
        record.key,
        "entityId",
        "Idempotency result does not reference an owned entity.",
      );
    }
  }
}

function checkSequences(
  sequences: Record<string, number>,
  collections: {
    studies: readonly { id: string }[];
    sites: readonly { id: string }[];
    protocols: readonly { id: string }[];
    amendments: readonly { id: string }[];
    plans: readonly { id: string }[];
    tasks: readonly { id: string }[];
    evidence: readonly { id: string }[];
    activations: readonly { id: string }[];
    audits: readonly { eventId: string }[];
  },
  fail: IssueWriter,
): void {
  const highest = new Map<string, number>();
  const consider = (prefix: string, id: string): void => {
    const start = `${prefix}_`;
    if (!id.startsWith(start)) {
      return;
    }
    const body = id.slice(start.length);
    if (!/^\d{12}$/.test(body)) {
      return;
    }
    const value = Number(body);
    highest.set(prefix, Math.max(highest.get(prefix) ?? 0, value));
  };
  for (const item of collections.studies) consider("stdy", item.id);
  for (const item of collections.sites) consider("site", item.id);
  for (const item of collections.protocols) consider("ptcl", item.id);
  for (const item of collections.amendments) consider("amnd", item.id);
  for (const item of collections.plans) consider("plan", item.id);
  for (const item of collections.tasks) consider("task", item.id);
  for (const item of collections.evidence) consider("evdn", item.id);
  for (const item of collections.activations) consider("actv", item.id);
  for (const item of collections.audits) consider("evt", item.eventId);
  for (const prefix of SEQUENCE_PREFIXES) {
    const next = sequences[prefix] ?? 0;
    const used = highest.get(prefix) ?? 0;
    if (used > 0 && sequences[prefix] === undefined) {
      fail("sequence_missing", "sequences", null, prefix, "A used identifier sequence is missing.");
    }
    if (next < used) {
      fail(
        "sequence_collision",
        "sequences",
        null,
        prefix,
        "The next identifier would collide with an existing record.",
      );
    }
  }
}

type IssueWriter = (
  code: string,
  collection: string,
  recordId: string | null,
  path: string,
  message: string,
) => void;

function readAuditIntegrity(
  value: unknown,
  audits: readonly AuditEvent[],
  fail: IssueWriter,
): AuditIntegrity {
  if (!isRecord(value) || !exactKeys(value, ["algorithm", "genesis", "entries"])) {
    fail(
      "invalid_field",
      "auditIntegrity",
      null,
      "auditIntegrity",
      "Audit integrity is incomplete.",
    );
    return emptyAuditIntegrity();
  }
  if (
    value["algorithm"] !== "sha256" ||
    typeof value["genesis"] !== "string" ||
    !Array.isArray(value["entries"])
  ) {
    fail(
      "invalid_field",
      "auditIntegrity",
      null,
      "auditIntegrity",
      "Audit integrity fields are not valid.",
    );
    return emptyAuditIntegrity();
  }
  const entries: AuditIntegrity["entries"] = [];
  for (const entry of value["entries"]) {
    if (
      !isRecord(entry) ||
      !exactKeys(entry, ["eventId", "previousHash", "hash"]) ||
      typeof entry["eventId"] !== "string" ||
      typeof entry["previousHash"] !== "string" ||
      typeof entry["hash"] !== "string"
    ) {
      fail("invalid_field", "auditIntegrity", null, "entries", "An audit link is not valid.");
      return emptyAuditIntegrity();
    }
    entries.push({
      eventId: entry["eventId"],
      previousHash: entry["previousHash"],
      hash: entry["hash"],
    });
  }
  const integrity: AuditIntegrity = {
    algorithm: "sha256",
    genesis: value["genesis"],
    entries,
  };
  const problem = verifyAuditChain(audits, integrity);
  if (problem !== null) {
    fail(problem.code, "auditIntegrity", null, "entries", problem.message);
  }
  return integrity;
}

function readSequences(value: unknown, fail: IssueWriter): Record<string, number> {
  if (!isRecord(value)) {
    fail("invalid_field", "sequences", null, "sequences", "Sequences must be an object.");
    return {};
  }
  const sequences: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!(SEQUENCE_PREFIXES as readonly string[]).includes(key)) {
      fail("invalid_field", "sequences", null, key, "Sequence prefix is not recognized.");
      continue;
    }
    if (!Number.isSafeInteger(entry) || (entry as number) < 0) {
      fail(
        "invalid_field",
        "sequences",
        null,
        key,
        "Sequence must be a non-negative safe integer.",
      );
      continue;
    }
    sequences[key] = entry as number;
  }
  return sequences;
}

function readStudies(value: unknown, fail: IssueWriter): StudyRecord[] {
  return readCollection("studies", OPERATIONAL_LIMITS.studies, value, fail, (item, index) => {
    if (!exactKeys(item, ["id", "tenantId", "code", "status", "version", "createdBy"])) {
      fail("invalid_field", "studies", idOf(item), String(index), "Study fields are incomplete.");
      return null;
    }
    const id = requireId(parseStudyId(item["id"]), "studies", fail, "id");
    const tenantId = requireId(parseTenantId(item["tenantId"]), "studies", fail, "tenantId");
    const code = item["code"];
    const status = item["status"];
    const version = item["version"];
    const createdBy = item["createdBy"];
    if (
      id === null ||
      tenantId === null ||
      !isOperationalCode(code) ||
      !isStudyStatus(status) ||
      !positiveInt(version) ||
      !isSyntheticToken(createdBy)
    ) {
      fail("invalid_field", "studies", id, "study", "Study record is not valid.");
      return null;
    }
    return {
      id,
      tenantId,
      code,
      status,
      version,
      createdBy,
    };
  });
}

function readSites(value: unknown, fail: IssueWriter): SiteRecord[] {
  return readCollection("sites", OPERATIONAL_LIMITS.sites, value, fail, (item) => {
    if (!exactKeys(item, ["id", "tenantId", "studyId", "code", "status", "version"])) {
      fail("invalid_field", "sites", idOf(item), "site", "Site fields are incomplete.");
      return null;
    }
    const id = requireId(parseSiteId(item["id"]), "sites", fail, "id");
    const tenantId = requireId(parseTenantId(item["tenantId"]), "sites", fail, "tenantId");
    const studyId = requireId(parseStudyId(item["studyId"]), "sites", fail, "studyId");
    const code = item["code"];
    const status = item["status"];
    const version = item["version"];
    if (
      id === null ||
      tenantId === null ||
      studyId === null ||
      !isOperationalCode(code) ||
      !isSiteStatus(status) ||
      !positiveInt(version)
    ) {
      fail("invalid_field", "sites", id, "site", "Site record is not valid.");
      return null;
    }
    return {
      id,
      tenantId,
      studyId,
      code,
      status,
      version,
    };
  });
}

function readProtocols(value: unknown, fail: IssueWriter): ProtocolRecord[] {
  return readCollection("protocols", OPERATIONAL_LIMITS.protocols, value, fail, (item) => {
    if (!exactKeys(item, ["id", "tenantId", "studyId", "label", "version"])) {
      fail("invalid_field", "protocols", idOf(item), "protocol", "Protocol fields are incomplete.");
      return null;
    }
    const parsed = parseProtocolId(item["id"]);
    const tenantId = requireId(parseTenantId(item["tenantId"]), "protocols", fail, "tenantId");
    const studyId = requireId(parseStudyId(item["studyId"]), "protocols", fail, "studyId");
    if (
      !parsed.ok ||
      tenantId === null ||
      studyId === null ||
      !isOperationalCode(item["label"]) ||
      !positiveInt(item["version"])
    ) {
      fail(
        "invalid_field",
        "protocols",
        parsed.ok ? parsed.value : null,
        "protocol",
        "Protocol record is not valid.",
      );
      return null;
    }
    return { id: parsed.value, tenantId, studyId, label: item["label"], version: item["version"] };
  });
}

function readAmendments(value: unknown, fail: IssueWriter): AmendmentRecord[] {
  return readCollection("amendments", OPERATIONAL_LIMITS.amendments, value, fail, (item) => {
    if (!exactKeys(item, ["id", "tenantId", "studyId", "protocolId", "code", "version"])) {
      fail(
        "invalid_field",
        "amendments",
        idOf(item),
        "amendment",
        "Amendment fields are incomplete.",
      );
      return null;
    }
    const id = requireId(parseAmendmentId(item["id"]), "amendments", fail, "id");
    const tenantId = requireId(parseTenantId(item["tenantId"]), "amendments", fail, "tenantId");
    const studyId = requireId(parseStudyId(item["studyId"]), "amendments", fail, "studyId");
    const protocolId = parseProtocolId(item["protocolId"]);
    if (
      id === null ||
      tenantId === null ||
      studyId === null ||
      !protocolId.ok ||
      !isOperationalCode(item["code"]) ||
      !positiveInt(item["version"])
    ) {
      fail("invalid_field", "amendments", id, "amendment", "Amendment record is not valid.");
      return null;
    }
    return {
      id,
      tenantId,
      studyId,
      protocolId: protocolId.value,
      code: item["code"],
      version: item["version"],
    };
  });
}

function readPlans(value: unknown, fail: IssueWriter): PlanRecord[] {
  return readCollection("plans", OPERATIONAL_LIMITS.plans, value, fail, (item) => {
    if (
      !exactKeys(item, [
        "id",
        "tenantId",
        "amendmentId",
        "status",
        "obligations",
        "version",
        "approvedBy",
      ])
    ) {
      fail("invalid_field", "plans", idOf(item), "plan", "Plan fields are incomplete.");
      return null;
    }
    const id = requireId(parseRecordId("plan", item["id"]), "plans", fail, "id");
    const tenantId = requireId(parseTenantId(item["tenantId"]), "plans", fail, "tenantId");
    const amendmentId = requireId(
      parseAmendmentId(item["amendmentId"]),
      "plans",
      fail,
      "amendmentId",
    );
    const obligations = readObligations(item["obligations"], id, fail);
    const status = item["status"];
    const version = item["version"];
    const approvedBy = item["approvedBy"];
    if (
      id === null ||
      tenantId === null ||
      amendmentId === null ||
      obligations === null ||
      !isPlanStatus(status) ||
      !positiveInt(version) ||
      !(approvedBy === null || isSyntheticToken(approvedBy)) ||
      (status === "approved" && !isSyntheticToken(approvedBy))
    ) {
      fail("invalid_field", "plans", id, "plan", "Plan record is not valid.");
      return null;
    }
    return {
      id,
      tenantId,
      amendmentId,
      status,
      obligations,
      version,
      approvedBy: approvedBy === null ? null : approvedBy,
    };
  });
}

function readTasks(value: unknown, fail: IssueWriter): TaskRecord[] {
  return readCollection("tasks", OPERATIONAL_LIMITS.tasks, value, fail, (item) => {
    if (
      !exactKeys(item, [
        "id",
        "tenantId",
        "studyId",
        "siteId",
        "amendmentId",
        "obligationCode",
        "version",
      ])
    ) {
      fail("invalid_field", "tasks", idOf(item), "task", "Task fields are incomplete.");
      return null;
    }
    const id = requireId(parseRecordId("task", item["id"]), "tasks", fail, "id");
    const tenantId = requireId(parseTenantId(item["tenantId"]), "tasks", fail, "tenantId");
    const studyId = requireId(parseStudyId(item["studyId"]), "tasks", fail, "studyId");
    const siteId = requireId(parseSiteId(item["siteId"]), "tasks", fail, "siteId");
    const amendmentId = requireId(
      parseAmendmentId(item["amendmentId"]),
      "tasks",
      fail,
      "amendmentId",
    );
    if (
      id === null ||
      tenantId === null ||
      studyId === null ||
      siteId === null ||
      amendmentId === null ||
      !isOperationalCode(item["obligationCode"]) ||
      !positiveInt(item["version"])
    ) {
      fail("invalid_field", "tasks", id, "task", "Task record is not valid.");
      return null;
    }
    return {
      id,
      tenantId,
      studyId,
      siteId,
      amendmentId,
      obligationCode: item["obligationCode"],
      version: item["version"],
    };
  });
}

function readEvidence(value: unknown, fail: IssueWriter): EvidenceRecord[] {
  return readCollection("evidence", OPERATIONAL_LIMITS.evidence, value, fail, (item) => {
    if (
      !exactKeys(item, [
        "id",
        "tenantId",
        "siteId",
        "taskId",
        "state",
        "version",
        "submittedBy",
        "reviewedBy",
        "rejectionReason",
      ])
    ) {
      fail("invalid_field", "evidence", idOf(item), "evidence", "Evidence fields are incomplete.");
      return null;
    }
    const id = requireId(parseRecordId("evdn", item["id"]), "evidence", fail, "id");
    const tenantId = requireId(parseTenantId(item["tenantId"]), "evidence", fail, "tenantId");
    const siteId = requireId(parseSiteId(item["siteId"]), "evidence", fail, "siteId");
    const taskId = requireId(parseRecordId("task", item["taskId"]), "evidence", fail, "taskId");
    const state = item["state"];
    const submittedBy = item["submittedBy"];
    const reviewedBy = item["reviewedBy"];
    const rejectionReason = item["rejectionReason"];
    const reviewed = state === "accepted" || state === "rejected";
    if (
      id === null ||
      tenantId === null ||
      siteId === null ||
      taskId === null ||
      !isStoredEvidenceState(state) ||
      !positiveInt(item["version"]) ||
      !isSyntheticToken(submittedBy) ||
      (reviewed && !isSyntheticToken(reviewedBy)) ||
      (!reviewed && reviewedBy !== null) ||
      (state === "rejected" && !isOperationalCode(rejectionReason)) ||
      (state !== "rejected" && rejectionReason !== null)
    ) {
      fail("invalid_field", "evidence", id, "evidence", "Evidence record is not valid.");
      return null;
    }
    return {
      id,
      tenantId,
      siteId,
      taskId,
      state: state as EvidenceState,
      version: item["version"],
      submittedBy,
      reviewedBy: reviewed ? (reviewedBy as string) : null,
      rejectionReason: state === "rejected" ? (rejectionReason as string) : null,
    };
  });
}

function readActivations(value: unknown, fail: IssueWriter): ActivationRecord[] {
  return readCollection("activations", OPERATIONAL_LIMITS.activations, value, fail, (item) => {
    if (
      !exactKeys(item, [
        "id",
        "tenantId",
        "studyId",
        "siteId",
        "amendmentId",
        "decision",
        "readiness",
        "actorId",
        "reasonCode",
        "version",
        "createdAt",
      ])
    ) {
      fail(
        "invalid_field",
        "activations",
        idOf(item),
        "activation",
        "Activation fields are incomplete.",
      );
      return null;
    }
    const id = requireId(parseRecordId("actv", item["id"]), "activations", fail, "id");
    const tenantId = requireId(parseTenantId(item["tenantId"]), "activations", fail, "tenantId");
    const studyId = requireId(parseStudyId(item["studyId"]), "activations", fail, "studyId");
    const siteId = requireId(parseSiteId(item["siteId"]), "activations", fail, "siteId");
    const amendmentId = requireId(
      parseAmendmentId(item["amendmentId"]),
      "activations",
      fail,
      "amendmentId",
    );
    const decision = item["decision"];
    const readiness = item["readiness"];
    const actorId = item["actorId"];
    const reasonCode = item["reasonCode"];
    const version = item["version"];
    const createdAt = item["createdAt"];
    if (
      id === null ||
      tenantId === null ||
      studyId === null ||
      siteId === null ||
      amendmentId === null ||
      !isActivationDecision(decision) ||
      !isReadinessOutcome(readiness) ||
      !isSyntheticToken(actorId) ||
      !isOperationalCode(reasonCode) ||
      !positiveInt(version) ||
      !isUtcInstant(createdAt)
    ) {
      fail("invalid_field", "activations", id, "activation", "Activation record is not valid.");
      return null;
    }
    return {
      id,
      tenantId,
      studyId,
      siteId,
      amendmentId,
      decision,
      readiness,
      actorId,
      reasonCode,
      version,
      createdAt,
    };
  });
}

function readAudits(value: unknown, fail: IssueWriter): AuditEvent[] {
  return readCollection("audits", OPERATIONAL_LIMITS.audits, value, fail, (item) => {
    if (
      !exactKeys(item, [
        "eventId",
        "tenantId",
        "siteId",
        "actorId",
        "commandId",
        "operation",
        "targetEntity",
        "previousVersion",
        "resultingVersion",
        "outcome",
        "reasonCode",
        "timestamp",
      ])
    ) {
      fail("invalid_field", "audits", idOf(item), "audit", "Audit fields are incomplete.");
      return null;
    }
    const eventId = requireId(parseRecordId("evt", item["eventId"]), "audits", fail, "eventId");
    const tenantId = requireId(parseTenantId(item["tenantId"]), "audits", fail, "tenantId");
    const siteId = item["siteId"];
    const siteOk = siteId === null || parseSiteId(siteId).ok;
    const outcome = item["outcome"];
    if (
      eventId === null ||
      tenantId === null ||
      !siteOk ||
      !isSyntheticToken(item["actorId"]) ||
      !isSyntheticToken(item["commandId"]) ||
      !isSyntheticToken(item["operation"]) ||
      !isSyntheticToken(item["targetEntity"]) ||
      !isSyntheticToken(item["reasonCode"]) ||
      !versionOrNull(item["previousVersion"]) ||
      !versionOrNull(item["resultingVersion"]) ||
      (outcome !== "applied" &&
        outcome !== "duplicate" &&
        outcome !== "conflict" &&
        outcome !== "denied" &&
        outcome !== "invalid_transition") ||
      !isUtcInstant(item["timestamp"])
    ) {
      fail("invalid_field", "audits", eventId, "audit", "Audit record is not valid.");
      return null;
    }
    return {
      eventId,
      tenantId,
      siteId: siteId === null ? null : (siteId as string),
      actorId: item["actorId"],
      commandId: item["commandId"],
      operation: item["operation"],
      targetEntity: item["targetEntity"],
      previousVersion: item["previousVersion"] as number | null,
      resultingVersion: item["resultingVersion"] as number | null,
      outcome,
      reasonCode: item["reasonCode"],
      timestamp: item["timestamp"],
    };
  });
}

export function isPersistedIdempotencyRecord(item: {
  readonly key: unknown;
  readonly tenantId: unknown;
  readonly actorId: unknown;
  readonly commandType: unknown;
  readonly fingerprint: unknown;
  readonly outcome: unknown;
  readonly entityId: unknown;
  readonly correlationId: unknown;
  readonly createdAt: unknown;
}): item is {
  readonly key: string;
  readonly tenantId: string;
  readonly actorId: string;
  readonly commandType: keyof typeof COMMAND_ENTITY;
  readonly fingerprint: string;
  readonly outcome: "applied";
  readonly entityId: string;
  readonly correlationId: string;
  readonly createdAt: string;
} {
  const commandType = item.commandType;
  return (
    isIdempotencyKey(item.key) &&
    parseTenantId(item.tenantId).ok &&
    isSyntheticToken(item.actorId) &&
    typeof commandType === "string" &&
    commandType in COMMAND_ENTITY &&
    isCanonicalFingerprint(item.fingerprint, OPERATIONAL_LIMITS.fingerprintLength) &&
    item.outcome === "applied" &&
    parseEntity(commandType, item.entityId) &&
    isSyntheticToken(item.correlationId) &&
    isUtcInstant(item.createdAt)
  );
}

function readIdempotency(value: unknown, fail: IssueWriter): IdempotencyRecord[] {
  return readCollection("idempotency", OPERATIONAL_LIMITS.idempotency, value, fail, (item) => {
    if (
      !exactKeys(item, [
        "key",
        "tenantId",
        "actorId",
        "commandType",
        "fingerprint",
        "outcome",
        "entityId",
        "correlationId",
        "createdAt",
      ])
    ) {
      fail(
        "invalid_field",
        "idempotency",
        idOf(item),
        "idempotency",
        "Idempotency fields are incomplete.",
      );
      return null;
    }
    const candidate = {
      key: item["key"],
      tenantId: item["tenantId"],
      actorId: item["actorId"],
      commandType: item["commandType"],
      fingerprint: item["fingerprint"],
      outcome: item["outcome"],
      entityId: item["entityId"],
      correlationId: item["correlationId"],
      createdAt: item["createdAt"],
    };
    if (!isPersistedIdempotencyRecord(candidate)) {
      fail(
        "invalid_field",
        "idempotency",
        stringOrNull(item["key"]),
        "idempotency",
        "Idempotency record is not valid.",
      );
      return null;
    }
    return candidate;
  });
}

function parseEntity(commandType: string, entityId: unknown): boolean {
  if (commandType === "study:create") return parseStudyId(entityId).ok;
  if (commandType === "site:register") return parseSiteId(entityId).ok;
  if (commandType === "protocol:register") return parseProtocolId(entityId).ok;
  if (commandType === "amendment:register" || commandType === "task:generate") {
    return parseAmendmentId(entityId).ok;
  }
  if (commandType === "plan:write" || commandType === "plan:approve") {
    return parseRecordId("plan", entityId).ok;
  }
  if (commandType.startsWith("evidence:")) return parseRecordId("evdn", entityId).ok;
  if (commandType === "site:activate") return parseRecordId("actv", entityId).ok;
  return false;
}

function readObligations(
  value: unknown,
  planId: string | null,
  fail: IssueWriter,
): { code: string; mandatory: boolean }[] | null {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > OPERATIONAL_LIMITS.obligationsPerPlan
  ) {
    fail("invalid_field", "plans", planId, "obligations", "Obligation list is empty or too large.");
    return null;
  }
  const seen = new Set<string>();
  const obligations: { code: string; mandatory: boolean }[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || !exactKeys(entry, ["code", "mandatory"])) {
      fail("invalid_field", "plans", planId, "obligations", "Obligation shape is not valid.");
      return null;
    }
    if (!isOperationalCode(entry["code"]) || typeof entry["mandatory"] !== "boolean") {
      fail("invalid_field", "plans", planId, "obligations", "Obligation code is not valid.");
      return null;
    }
    if (seen.has(entry["code"])) {
      fail(
        "duplicate_natural_key",
        "plans",
        planId,
        "obligations",
        "Obligation code is duplicated.",
      );
      return null;
    }
    seen.add(entry["code"]);
    obligations.push({ code: entry["code"], mandatory: entry["mandatory"] });
  }
  return obligations;
}

function readCollection<T extends { id?: string; eventId?: string; key?: string }>(
  collection: string,
  limit: number,
  value: unknown,
  fail: IssueWriter,
  read: (item: Record<string, unknown>, index: number) => T | null,
): T[] {
  if (!Array.isArray(value)) {
    fail("invalid_field", collection, null, collection, "Collection must be an array.");
    return [];
  }
  if (value.length > limit) {
    fail("limit_exceeded", collection, null, collection, "Collection exceeds the local limit.");
    return [];
  }
  const records: T[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const item: unknown = value[index];
    if (!isRecord(item)) {
      fail("invalid_field", collection, null, String(index), "Record must be an object.");
      continue;
    }
    const record = read(item, index);
    if (record === null) {
      continue;
    }
    const identity = record.id ?? record.eventId ?? record.key ?? String(index);
    if (seen.has(identity)) {
      fail("duplicate_id", collection, identity, "id", "Record identifier is duplicated.");
      continue;
    }
    seen.add(identity);
    records.push(record);
  }
  return records;
}

function requireId(
  parsed: { ok: true; value: string } | { ok: false },
  collection: string,
  fail: IssueWriter,
  path: string,
): string | null {
  if (!parsed.ok) {
    fail("invalid_identifier", collection, null, path, "Identifier grammar was rejected.");
    return null;
  }
  return parsed.value;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => actual.includes(key));
}

function positiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function versionOrNull(value: unknown): boolean {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

function idOf(value: Record<string, unknown>): string | null {
  return typeof value["id"] === "string" ? value["id"] : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
