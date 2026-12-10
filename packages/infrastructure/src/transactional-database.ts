import type { AuditEvent } from "@trialrelay/domain";
import type { OperationalDatabase, UnitOfWork } from "@trialrelay/application";
import {
  emptyOperationalState,
  extendAuditChain,
  planMigrations,
  validateOperationalState,
  type OperationalMigration,
  type ActivationRecord,
  type AmendmentRecord,
  type EvidenceRecord,
  type IdempotencyRecord,
  type OperationalState,
  type PlanRecord,
  type ProtocolRecord,
  type SiteRecord,
  type StudyRecord,
  type TaskRecord,
} from "@trialrelay/application";

import {
  commitOperationalFile,
  diagnosePersistence,
  ensureDirectory,
  nodeFileStore,
  PersistenceCommittedError,
  type FileStore,
} from "./file-store.ts";

/**
 * Single-process compare-and-set. Commands run one at a time.
 * A second in-flight command sees the committed version and conflicts
 * when it still presents the old expected version.
 * This is not multi-process database isolation and not Forge storage.
 */
export interface StorageFaults {
  readonly failNextIdempotencyWrite?: boolean;
  readonly failNextAuditAppend?: boolean;
}

export class TransactionalDatabase implements OperationalDatabase {
  private chain: Promise<void> = Promise.resolve();
  private state: OperationalState;
  private readonly persist: ((state: OperationalState) => void) | undefined;
  private readonly faults: StorageFaults;
  private hold: (() => Promise<void>) | null = null;

  constructor(
    state: OperationalState,
    persist?: (state: OperationalState) => void,
    faults: StorageFaults = {},
  ) {
    this.state = state;
    this.persist = persist;
    this.faults = faults;
  }

  /**
   * Test hook. The callback runs after this transaction acquires the
   * single-process queue and before it commits. Production leaves it unset.
   */
  setTransactionHold(hold: (() => Promise<void>) | null): void {
    this.hold = hold;
  }

  exportState(): OperationalState {
    return structuredClone(this.state);
  }

  replaceAll(next: OperationalState): Promise<void> {
    const run = this.chain.then(async () => {
      if (this.hold !== null) {
        await this.hold();
      }
      const snapshot = structuredClone(this.state);
      const committed = structuredClone(next);
      try {
        this.persist?.(structuredClone(committed));
      } catch (error) {
        if (error instanceof PersistenceCommittedError) {
          this.state = committed;
        } else {
          this.state = snapshot;
        }
        throw error;
      }
      this.state = committed;
    });
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  transact<T>(work: (tx: UnitOfWork) => Promise<T> | T): Promise<T> {
    const run = this.chain.then(async () => {
      if (this.hold !== null) {
        await this.hold();
      }
      const snapshot = structuredClone(this.state);
      const draft = new Draft(structuredClone(this.state), this.faults);
      try {
        const result = await work(draft);
        const committed = draft.snapshot();
        try {
          this.persist?.(structuredClone(committed));
        } catch (error) {
          if (error instanceof PersistenceCommittedError) {
            this.state = committed;
          } else {
            this.state = snapshot;
          }
          throw error;
        }
        this.state = committed;
        return result;
      } catch (error) {
        if (!(error instanceof PersistenceCommittedError)) {
          this.state = snapshot;
        }
        throw error;
      }
    });
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

export const OPERATIONAL_SCHEMA_VERSION = 1;
export const STATE_VALIDATOR_VERSION = 1;
export const SUPPORTED_SCHEMA_VERSIONS = [OPERATIONAL_SCHEMA_VERSION] as const;

/** No historical migration exists. Tests may pass a fixture migration. */
export const operationalMigrations: readonly OperationalMigration[] = [];

export type { OperationalMigration };

export function openJsonDatabase(
  filePath: string,
  store: FileStore = nodeFileStore(),
): TransactionalDatabase {
  ensureDirectory(filePath);
  const diagnosis = diagnosePersistence(filePath, store, validateRaw);
  if (diagnosis.action === "blocked") {
    throw new Error(`persistence_recovery:${diagnosis.code}`);
  }
  const initial =
    diagnosis.action === "load" ? readOperationalFile(diagnosis.raw) : emptyOperationalState();
  return new TransactionalDatabase(initial, (state) => {
    const validated = requireOperationalState(state);
    commitOperationalFile(filePath, serializeOperationalState(validated), store, validateRaw, {
      backup: false,
    });
  });
}

export function readOperationalFile(
  raw: string,
  migrations: readonly OperationalMigration[] = operationalMigrations,
): OperationalState {
  const parsed = parseEnvelope(raw);
  const schemaVersion = parsed["schemaVersion"];
  if (typeof schemaVersion !== "number") {
    throw new Error("invalid_operational_file:schema_version");
  }
  let state: unknown = parsed["state"];
  if (schemaVersion !== OPERATIONAL_SCHEMA_VERSION) {
    const plan = planMigrations(schemaVersion, OPERATIONAL_SCHEMA_VERSION, migrations);
    for (const step of plan.steps) {
      try {
        state = step.apply(state);
      } catch {
        throw new Error("invalid_operational_file:migration_failed");
      }
    }
    const migrated = requireOperationalState(state);
    const serialized = serializeOperationalState(migrated);
    const roundTrip = parseEnvelope(serialized);
    return requireOperationalState(roundTrip["state"]);
  }
  return requireOperationalState(state);
}

export function migrateOperationalFile(
  filePath: string,
  migrations: readonly OperationalMigration[],
  store: FileStore = nodeFileStore(),
): void {
  const next = readOperationalFile(store.read(filePath).toString("utf8"), migrations);
  commitOperationalFile(filePath, serializeOperationalState(next), store, validateRaw, {
    backup: true,
  });
}

function parseEnvelope(raw: string): Record<string, unknown> {
  if (raw.trim() === "") {
    throw new Error("invalid_operational_file:empty");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("invalid_operational_file:malformed");
  }
  if (!isRecord(parsed)) {
    throw new Error("invalid_operational_file:shape");
  }
  const allowed = ["schemaVersion", "validatorVersion", "state"];
  for (const key of Object.keys(parsed)) {
    if (!allowed.includes(key)) {
      throw new Error("invalid_operational_file:shape");
    }
  }
  if (typeof parsed["schemaVersion"] !== "number") {
    throw new Error("invalid_operational_file:schema_version");
  }
  if (
    parsed["validatorVersion"] !== undefined &&
    parsed["validatorVersion"] !== STATE_VALIDATOR_VERSION
  ) {
    throw new Error("invalid_operational_file:validator_version");
  }
  return parsed;
}

function validateRaw(raw: string): void {
  readOperationalFile(raw);
}

function requireOperationalState(state: unknown): OperationalState {
  const validated = validateOperationalState(state);
  if (!validated.ok) {
    throw new Error(`invalid_operational_file:state:${validated.issues[0]?.code ?? "invalid"}`);
  }
  return validated.value;
}

function serializeOperationalState(state: OperationalState): string {
  return JSON.stringify({
    schemaVersion: OPERATIONAL_SCHEMA_VERSION,
    validatorVersion: STATE_VALIDATOR_VERSION,
    state,
  });
}

export function openMemoryDatabase(): TransactionalDatabase {
  return new TransactionalDatabase(emptyOperationalState());
}

class Draft implements UnitOfWork {
  private state: OperationalState;
  private readonly faults: StorageFaults;

  constructor(state: OperationalState, faults: StorageFaults) {
    this.state = state;
    this.faults = faults;
  }

  snapshot(): OperationalState {
    return this.state;
  }

  nextId(prefix: string): string {
    const current = this.state.sequences[prefix] ?? 0;
    const value = current + 1;
    this.state.sequences[prefix] = value;
    return `${prefix}_${String(value).padStart(12, "0")}`;
  }

  findIdempotency(tenantId: string, key: string): IdempotencyRecord | null {
    return (
      this.state.idempotency.find((item) => item.tenantId === tenantId && item.key === key) ?? null
    );
  }

  saveIdempotency(record: IdempotencyRecord): void {
    if (this.faults.failNextIdempotencyWrite === true) {
      throw new Error("idempotency_write_failed");
    }
    this.state.idempotency.push(record);
  }

  appendAudit(event: AuditEvent): void {
    if (this.faults.failNextAuditAppend === true) {
      throw new Error("audit_append_failed");
    }
    if (this.state.audits.some((item) => item.eventId === event.eventId)) {
      throw new Error("duplicate_audit_event");
    }
    const integrity = extendAuditChain(this.state.auditIntegrity, this.state.audits, event);
    this.state.audits.push(event);
    this.state.auditIntegrity = integrity;
  }

  listAudits(tenantId: string, offset: number, limit: number): readonly AuditEvent[] {
    return this.state.audits
      .filter((event) => event.tenantId === tenantId)
      .slice()
      .sort(
        (left, right) =>
          left.timestamp.localeCompare(right.timestamp) ||
          left.eventId.localeCompare(right.eventId),
      )
      .slice(offset, offset + limit);
  }

  listStudies(tenantId: string): readonly StudyRecord[] {
    return this.state.studies.filter((item) => item.tenantId === tenantId);
  }

  findStudy(tenantId: string, id: string): StudyRecord | null {
    return this.state.studies.find((item) => item.tenantId === tenantId && item.id === id) ?? null;
  }

  listSites(tenantId: string, studyId: string): readonly SiteRecord[] {
    return this.state.sites.filter(
      (item) => item.tenantId === tenantId && item.studyId === studyId,
    );
  }

  findSite(tenantId: string, id: string): SiteRecord | null {
    return this.state.sites.find((item) => item.tenantId === tenantId && item.id === id) ?? null;
  }

  insertStudy(record: StudyRecord): void {
    this.state.studies.push(record);
  }

  insertSite(record: SiteRecord): void {
    this.state.sites.push(record);
  }

  saveSite(record: SiteRecord): void {
    this.state.sites = replaceById(this.state.sites, record);
  }

  findProtocol(tenantId: string, id: string): ProtocolRecord | null {
    return (
      this.state.protocols.find((item) => item.tenantId === tenantId && item.id === id) ?? null
    );
  }

  listProtocols(tenantId: string, studyId: string): readonly ProtocolRecord[] {
    return this.state.protocols.filter(
      (item) => item.tenantId === tenantId && item.studyId === studyId,
    );
  }

  insertProtocol(record: ProtocolRecord): void {
    this.state.protocols.push(record);
  }

  listAmendments(tenantId: string): readonly AmendmentRecord[] {
    return this.state.amendments.filter((item) => item.tenantId === tenantId);
  }

  findAmendment(tenantId: string, id: string): AmendmentRecord | null {
    return (
      this.state.amendments.find((item) => item.tenantId === tenantId && item.id === id) ?? null
    );
  }

  insertAmendment(record: AmendmentRecord): void {
    this.state.amendments.push(record);
  }

  findPlan(tenantId: string, amendmentId: string): PlanRecord | null {
    return (
      this.state.plans.find(
        (item) => item.tenantId === tenantId && item.amendmentId === amendmentId,
      ) ?? null
    );
  }

  insertPlan(record: PlanRecord): void {
    this.state.plans.push(record);
  }

  savePlan(record: PlanRecord): void {
    this.state.plans = replaceById(this.state.plans, record);
  }

  findTask(tenantId: string, id: string): TaskRecord | null {
    return this.state.tasks.find((item) => item.tenantId === tenantId && item.id === id) ?? null;
  }

  findTaskByKey(
    tenantId: string,
    siteId: string,
    amendmentId: string,
    code: string,
  ): TaskRecord | null {
    return (
      this.state.tasks.find(
        (item) =>
          item.tenantId === tenantId &&
          item.siteId === siteId &&
          item.amendmentId === amendmentId &&
          item.obligationCode === code,
      ) ?? null
    );
  }

  listTasks(tenantId: string, siteId: string, amendmentId: string): readonly TaskRecord[] {
    return this.state.tasks.filter(
      (item) =>
        item.tenantId === tenantId && item.siteId === siteId && item.amendmentId === amendmentId,
    );
  }

  insertTask(record: TaskRecord): void {
    this.state.tasks.push(record);
  }

  findEvidence(tenantId: string, id: string): EvidenceRecord | null {
    return this.state.evidence.find((item) => item.tenantId === tenantId && item.id === id) ?? null;
  }

  findEvidenceForTask(tenantId: string, taskId: string): EvidenceRecord | null {
    return (
      this.state.evidence.find((item) => item.tenantId === tenantId && item.taskId === taskId) ??
      null
    );
  }

  insertEvidence(record: EvidenceRecord): void {
    this.state.evidence.push(record);
  }

  saveEvidence(record: EvidenceRecord): void {
    this.state.evidence = replaceById(this.state.evidence, record);
  }

  latestActivation(tenantId: string, siteId: string, amendmentId: string): ActivationRecord | null {
    const matches = this.state.activations.filter(
      (item) =>
        item.tenantId === tenantId && item.siteId === siteId && item.amendmentId === amendmentId,
    );
    return matches.at(-1) ?? null;
  }

  insertActivation(record: ActivationRecord): void {
    this.state.activations.push(record);
  }
}

function replaceById<T extends { id: string }>(records: T[], next: T): T[] {
  return records.map((record) => (record.id === next.id ? next : record));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
