import type { AuditEvent } from "@trialrelay/domain";
import {
  emptyAuditIntegrity,
  extendAuditChain,
  type ActivationRecord,
  type AmendmentRecord,
  type AuditIntegrity,
  type EvidenceRecord,
  type IdempotencyRecord,
  type PlanRecord,
  type ProtocolRecord,
  type SiteRecord,
  type StudyRecord,
  type TaskRecord,
  type UnitOfWork,
} from "@trialrelay/application";

import { DatabaseSync, type StatementSync } from "node:sqlite";

import { SQLITE_MIGRATION_V1, SQLITE_SCHEMA_VERSION } from "./sqlite-schema.ts";

export interface SqliteFaults {
  readonly failNextAuditAppend?: boolean;
  readonly failNextIdempotencyWrite?: boolean;
  readonly failBeforeCommit?: boolean;
}

export interface SqliteOperationalDatabase {
  transact<T>(work: (tx: UnitOfWork) => Promise<T> | T): Promise<T>;
  close(): void;
  setFaults(faults: SqliteFaults): void;
}

export function openSqliteDatabase(filePath: string): SqliteOperationalDatabase {
  const db = new DatabaseSync(filePath);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 5000");
  migrate(db);
  return new SqliteDatabase(db);
}

export function sqliteVersion(): string {
  const db = new DatabaseSync(":memory:");
  try {
    const row = db.prepare("SELECT sqlite_version() AS v").get() as { v: string };
    return row.v;
  } finally {
    db.close();
  }
}

function migrate(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);
  const current = currentVersion(db);
  if (current === SQLITE_SCHEMA_VERSION) {
    return;
  }
  if (current > SQLITE_SCHEMA_VERSION) {
    throw new Error("sqlite_migration_unsupported");
  }
  if (current !== 0) {
    throw new Error("sqlite_migration_gap");
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(SQLITE_MIGRATION_V1);
    const integrity = emptyAuditIntegrity();
    db.prepare("INSERT INTO audit_meta (id, algorithm, genesis) VALUES (1, ?, ?)").run(
      integrity.algorithm,
      integrity.genesis,
    );
    db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(
      SQLITE_SCHEMA_VERSION,
      new Date().toISOString(),
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function currentVersion(db: DatabaseSync): number {
  const row = db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as {
    version: number | null;
  };
  return row.version ?? 0;
}

class SqliteDatabase implements SqliteOperationalDatabase {
  private faults: SqliteFaults = {};
  private chain: Promise<void> = Promise.resolve();
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  setFaults(faults: SqliteFaults): void {
    this.faults = faults;
  }

  close(): void {
    this.db.close();
  }

  transact<T>(work: (tx: UnitOfWork) => Promise<T> | T): Promise<T> {
    const run = this.chain.then(() => {
      this.db.exec("BEGIN IMMEDIATE");
      const tx = new SqliteUnit(this.db, this.faults);
      const faults = this.faults;
      this.faults = {};
      let finished = false;
      const finish = (commit: boolean): void => {
        if (finished) {
          return;
        }
        finished = true;
        this.db.exec(commit ? "COMMIT" : "ROLLBACK");
      };
      return Promise.resolve()
        .then(() => work(tx))
        .then((result) => {
          if (faults.failBeforeCommit === true) {
            throw new Error("sqlite_commit_aborted");
          }
          finish(true);
          return result;
        })
        .catch((error: unknown) => {
          finish(false);
          throw error;
        });
    });
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

class SqliteUnit implements UnitOfWork {
  private readonly db: DatabaseSync;
  private readonly faults: SqliteFaults;

  constructor(db: DatabaseSync, faults: SqliteFaults) {
    this.db = db;
    this.faults = faults;
  }

  nextId(prefix: string): string {
    this.db
      .prepare(
        `INSERT INTO sequences (prefix, value) VALUES (?, 1)
         ON CONFLICT(prefix) DO UPDATE SET value = value + 1`,
      )
      .run(prefix);
    const row = this.db.prepare("SELECT value FROM sequences WHERE prefix = ?").get(prefix) as {
      value: number;
    };
    return `${prefix}_${String(row.value).padStart(12, "0")}`;
  }

  findIdempotency(tenantId: string, key: string): IdempotencyRecord | null {
    return one<IdempotencyRecord>(
      this.db
        .prepare(
          `SELECT key, tenant_id AS tenantId, actor_id AS actorId, command_type AS commandType,
                  fingerprint, outcome, entity_id AS entityId, correlation_id AS correlationId,
                  created_at AS createdAt
           FROM idempotency WHERE tenant_id = ? AND key = ?`,
        )
        .get(tenantId, key),
    );
  }

  saveIdempotency(record: IdempotencyRecord): void {
    if (this.faults.failNextIdempotencyWrite === true) {
      throw new Error("idempotency_write_failed");
    }
    this.db
      .prepare(
        `INSERT INTO idempotency
         (tenant_id, key, actor_id, command_type, fingerprint, outcome, entity_id, correlation_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.tenantId,
        record.key,
        record.actorId,
        record.commandType,
        record.fingerprint,
        record.outcome,
        record.entityId,
        record.correlationId,
        record.createdAt,
      );
  }

  appendAudit(event: AuditEvent): void {
    if (this.faults.failNextAuditAppend === true) {
      throw new Error("audit_append_failed");
    }
    const existing = this.auditsInOrder();
    const integrity = this.integrity();
    const next = extendAuditChain(integrity, existing, event);
    const position = existing.length + 1;
    this.db
      .prepare(
        `INSERT INTO audits
         (position, event_id, tenant_id, site_id, actor_id, command_id, operation, target_entity,
          previous_version, resulting_version, outcome, reason_code, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        position,
        event.eventId,
        event.tenantId,
        event.siteId,
        event.actorId,
        event.commandId,
        event.operation,
        event.targetEntity,
        event.previousVersion,
        event.resultingVersion,
        event.outcome,
        event.reasonCode,
        event.timestamp,
      );
    const link = next.entries.at(-1);
    if (link === undefined) {
      throw new Error("audit_chain_gap");
    }
    this.db
      .prepare(
        `INSERT INTO audit_links (position, event_id, previous_hash, hash) VALUES (?, ?, ?, ?)`,
      )
      .run(position, link.eventId, link.previousHash, link.hash);
  }

  listAudits(tenantId: string, offset: number, limit: number): readonly AuditEvent[] {
    return this.db
      .prepare(
        `SELECT ${AUDIT_COLUMNS} FROM audits WHERE tenant_id = ?
         ORDER BY timestamp, event_id LIMIT ? OFFSET ?`,
      )
      .all(tenantId, limit, offset)
      .map((row) => auditOf(row));
  }

  listStudies(tenantId: string): readonly StudyRecord[] {
    return this.db
      .prepare(
        `SELECT id, tenant_id AS tenantId, code, status, version, created_by AS createdBy
         FROM studies WHERE tenant_id = ?`,
      )
      .all(tenantId)
      .map((row) => row as StudyRecord);
  }

  findStudy(tenantId: string, id: string): StudyRecord | null {
    return one(
      this.db
        .prepare(
          `SELECT id, tenant_id AS tenantId, code, status, version, created_by AS createdBy
           FROM studies WHERE tenant_id = ? AND id = ?`,
        )
        .get(tenantId, id),
    );
  }

  listSites(tenantId: string, studyId: string): readonly SiteRecord[] {
    return this.db
      .prepare(
        `SELECT id, tenant_id AS tenantId, study_id AS studyId, code, status, version
         FROM sites WHERE tenant_id = ? AND study_id = ?`,
      )
      .all(tenantId, studyId)
      .map((row) => row as SiteRecord);
  }

  findSite(tenantId: string, id: string): SiteRecord | null {
    return one(
      this.db
        .prepare(
          `SELECT id, tenant_id AS tenantId, study_id AS studyId, code, status, version
           FROM sites WHERE tenant_id = ? AND id = ?`,
        )
        .get(tenantId, id),
    );
  }

  insertStudy(record: StudyRecord): void {
    this.db
      .prepare(
        `INSERT INTO studies (id, tenant_id, code, status, version, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.tenantId,
        record.code,
        record.status,
        record.version,
        record.createdBy,
      );
  }

  insertSite(record: SiteRecord): void {
    this.db
      .prepare(
        `INSERT INTO sites (id, tenant_id, study_id, code, status, version)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(record.id, record.tenantId, record.studyId, record.code, record.status, record.version);
  }

  saveSite(record: SiteRecord): void {
    expectChange(
      this.db
        .prepare(
          `UPDATE sites SET code = ?, status = ?, version = ?
           WHERE id = ? AND tenant_id = ? AND version = ?`,
        )
        .run(
          record.code,
          record.status,
          record.version,
          record.id,
          record.tenantId,
          record.version - 1,
        ),
    );
  }

  findProtocol(tenantId: string, id: string): ProtocolRecord | null {
    return one(
      this.db
        .prepare(
          `SELECT id, tenant_id AS tenantId, study_id AS studyId, label, version
           FROM protocols WHERE tenant_id = ? AND id = ?`,
        )
        .get(tenantId, id),
    );
  }

  listProtocols(tenantId: string, studyId: string): readonly ProtocolRecord[] {
    return this.db
      .prepare(
        `SELECT id, tenant_id AS tenantId, study_id AS studyId, label, version
         FROM protocols WHERE tenant_id = ? AND study_id = ?`,
      )
      .all(tenantId, studyId)
      .map((row) => row as ProtocolRecord);
  }

  insertProtocol(record: ProtocolRecord): void {
    this.db
      .prepare(
        `INSERT INTO protocols (id, tenant_id, study_id, label, version) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(record.id, record.tenantId, record.studyId, record.label, record.version);
  }

  listAmendments(tenantId: string): readonly AmendmentRecord[] {
    return this.db
      .prepare(
        `SELECT id, tenant_id AS tenantId, study_id AS studyId, protocol_id AS protocolId, code, version
         FROM amendments WHERE tenant_id = ?`,
      )
      .all(tenantId)
      .map((row) => row as AmendmentRecord);
  }

  findAmendment(tenantId: string, id: string): AmendmentRecord | null {
    return one(
      this.db
        .prepare(
          `SELECT id, tenant_id AS tenantId, study_id AS studyId, protocol_id AS protocolId, code, version
           FROM amendments WHERE tenant_id = ? AND id = ?`,
        )
        .get(tenantId, id),
    );
  }

  insertAmendment(record: AmendmentRecord): void {
    this.db
      .prepare(
        `INSERT INTO amendments (id, tenant_id, study_id, protocol_id, code, version)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.tenantId,
        record.studyId,
        record.protocolId,
        record.code,
        record.version,
      );
  }

  findPlan(tenantId: string, amendmentId: string): PlanRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, tenant_id AS tenantId, amendment_id AS amendmentId, status, version,
                approved_by AS approvedBy
         FROM plans WHERE tenant_id = ? AND amendment_id = ?`,
      )
      .get(tenantId, amendmentId) as
      | {
          id: string;
          tenantId: string;
          amendmentId: string;
          status: "draft" | "approved";
          version: number;
          approvedBy: string | null;
        }
      | undefined;
    if (row === undefined) {
      return null;
    }
    const obligations = this.db
      .prepare(`SELECT code, mandatory FROM plan_obligations WHERE plan_id = ? ORDER BY position`)
      .all(row.id)
      .map((item) => {
        const obligation = item as { code: string; mandatory: number };
        return { code: obligation.code, mandatory: obligation.mandatory === 1 };
      });
    return { ...row, obligations };
  }

  insertPlan(record: PlanRecord): void {
    this.db
      .prepare(
        `INSERT INTO plans (id, tenant_id, amendment_id, status, version, approved_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.tenantId,
        record.amendmentId,
        record.status,
        record.version,
        record.approvedBy,
      );
    this.replaceObligations(record);
  }

  savePlan(record: PlanRecord): void {
    expectChange(
      this.db
        .prepare(
          `UPDATE plans SET status = ?, version = ?, approved_by = ?
           WHERE id = ? AND tenant_id = ? AND version = ?`,
        )
        .run(
          record.status,
          record.version,
          record.approvedBy,
          record.id,
          record.tenantId,
          record.version - 1,
        ),
    );
    this.db.prepare("DELETE FROM plan_obligations WHERE plan_id = ?").run(record.id);
    this.replaceObligations(record);
  }

  findTask(tenantId: string, id: string): TaskRecord | null {
    return one(
      this.db
        .prepare(
          `SELECT id, tenant_id AS tenantId, study_id AS studyId, site_id AS siteId,
                  amendment_id AS amendmentId, obligation_code AS obligationCode, version
           FROM tasks WHERE tenant_id = ? AND id = ?`,
        )
        .get(tenantId, id),
    );
  }

  findTaskByKey(
    tenantId: string,
    siteId: string,
    amendmentId: string,
    code: string,
  ): TaskRecord | null {
    return one(
      this.db
        .prepare(
          `SELECT id, tenant_id AS tenantId, study_id AS studyId, site_id AS siteId,
                  amendment_id AS amendmentId, obligation_code AS obligationCode, version
           FROM tasks WHERE tenant_id = ? AND site_id = ? AND amendment_id = ? AND obligation_code = ?`,
        )
        .get(tenantId, siteId, amendmentId, code),
    );
  }

  listTasks(tenantId: string, siteId: string, amendmentId: string): readonly TaskRecord[] {
    return this.db
      .prepare(
        `SELECT id, tenant_id AS tenantId, study_id AS studyId, site_id AS siteId,
                amendment_id AS amendmentId, obligation_code AS obligationCode, version
         FROM tasks WHERE tenant_id = ? AND site_id = ? AND amendment_id = ?`,
      )
      .all(tenantId, siteId, amendmentId)
      .map((row) => row as TaskRecord);
  }

  insertTask(record: TaskRecord): void {
    this.db
      .prepare(
        `INSERT INTO tasks
         (id, tenant_id, study_id, site_id, amendment_id, obligation_code, version)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.tenantId,
        record.studyId,
        record.siteId,
        record.amendmentId,
        record.obligationCode,
        record.version,
      );
  }

  findEvidence(tenantId: string, id: string): EvidenceRecord | null {
    return evidenceOf(
      this.db
        .prepare(`SELECT ${EVIDENCE_COLUMNS} FROM evidence WHERE tenant_id = ? AND id = ?`)
        .get(tenantId, id),
    );
  }

  findEvidenceForTask(tenantId: string, taskId: string): EvidenceRecord | null {
    return evidenceOf(
      this.db
        .prepare(`SELECT ${EVIDENCE_COLUMNS} FROM evidence WHERE tenant_id = ? AND task_id = ?`)
        .get(tenantId, taskId),
    );
  }

  insertEvidence(record: EvidenceRecord): void {
    this.db
      .prepare(
        `INSERT INTO evidence
         (id, tenant_id, site_id, task_id, state, version, submitted_by, reviewed_by, rejection_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.tenantId,
        record.siteId,
        record.taskId,
        record.state,
        record.version,
        record.submittedBy,
        record.reviewedBy,
        record.rejectionReason,
      );
  }

  saveEvidence(record: EvidenceRecord): void {
    expectChange(
      this.db
        .prepare(
          `UPDATE evidence
           SET state = ?, version = ?, submitted_by = ?, reviewed_by = ?, rejection_reason = ?
           WHERE id = ? AND tenant_id = ? AND version = ?`,
        )
        .run(
          record.state,
          record.version,
          record.submittedBy,
          record.reviewedBy,
          record.rejectionReason,
          record.id,
          record.tenantId,
          record.version - 1,
        ),
    );
  }

  latestActivation(tenantId: string, siteId: string, amendmentId: string): ActivationRecord | null {
    return one(
      this.db
        .prepare(
          `SELECT id, tenant_id AS tenantId, study_id AS studyId, site_id AS siteId,
                  amendment_id AS amendmentId, decision, readiness, actor_id AS actorId,
                  reason_code AS reasonCode, version, created_at AS createdAt
           FROM activations
           WHERE tenant_id = ? AND site_id = ? AND amendment_id = ?
           ORDER BY rowid DESC LIMIT 1`,
        )
        .get(tenantId, siteId, amendmentId),
    );
  }

  insertActivation(record: ActivationRecord): void {
    this.db
      .prepare(
        `INSERT INTO activations
         (id, tenant_id, study_id, site_id, amendment_id, decision, readiness, actor_id, reason_code, version, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.tenantId,
        record.studyId,
        record.siteId,
        record.amendmentId,
        record.decision,
        record.readiness,
        record.actorId,
        record.reasonCode,
        record.version,
        record.createdAt,
      );
  }

  private replaceObligations(record: PlanRecord): void {
    const insert = this.db.prepare(
      `INSERT INTO plan_obligations (plan_id, position, code, mandatory) VALUES (?, ?, ?, ?)`,
    );
    record.obligations.forEach((obligation, index) => {
      insert.run(record.id, index, obligation.code, obligation.mandatory ? 1 : 0);
    });
  }

  private auditsInOrder(): AuditEvent[] {
    return this.db
      .prepare(`SELECT ${AUDIT_COLUMNS} FROM audits ORDER BY position`)
      .all()
      .map((row) => auditOf(row));
  }

  private integrity(): AuditIntegrity {
    const meta = this.db.prepare("SELECT algorithm, genesis FROM audit_meta WHERE id = 1").get() as
      { algorithm: "sha256"; genesis: string } | undefined;
    if (meta === undefined) {
      throw new Error("audit_chain_gap");
    }
    const entries = this.db
      .prepare(
        `SELECT event_id AS eventId, previous_hash AS previousHash, hash
         FROM audit_links ORDER BY position`,
      )
      .all()
      .map((row) => row as AuditIntegrity["entries"][number]);
    return { algorithm: meta.algorithm, genesis: meta.genesis, entries };
  }
}

const AUDIT_COLUMNS = `event_id AS eventId, tenant_id AS tenantId, site_id AS siteId, actor_id AS actorId,
  command_id AS commandId, operation, target_entity AS targetEntity,
  previous_version AS previousVersion, resulting_version AS resultingVersion,
  outcome, reason_code AS reasonCode, timestamp`;

const EVIDENCE_COLUMNS = `id, tenant_id AS tenantId, site_id AS siteId, task_id AS taskId, state,
  version, submitted_by AS submittedBy, reviewed_by AS reviewedBy, rejection_reason AS rejectionReason`;

/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters -- T names the mapped row. */
function one<T>(row: unknown): T | null {
  if (row === undefined) {
    return null;
  }
  return row as T;
}
/* eslint-enable @typescript-eslint/no-unnecessary-type-parameters */

function evidenceOf(row: unknown): EvidenceRecord | null {
  if (row === undefined) {
    return null;
  }
  return row as EvidenceRecord;
}

function auditOf(row: unknown): AuditEvent {
  return row as AuditEvent;
}

function expectChange(result: ReturnType<StatementSync["run"]>): void {
  if (result.changes !== 1) {
    throw new Error("sqlite_version_conflict");
  }
}

export function demonstrateMigrationRollback(filePath: string): void {
  const db = new DatabaseSync(filePath);
  db.exec("BEGIN IMMEDIATE");
  db.exec("CREATE TABLE migration_probe (id INTEGER PRIMARY KEY)");
  db.exec("ROLLBACK");
  const row = db.prepare("SELECT name FROM sqlite_master WHERE name = 'migration_probe'").get();
  db.close();
  if (row !== undefined) {
    throw new Error("migration_probe_survived");
  }
}

export function sqliteIntegrityCheck(filePath: string): string {
  const db = new DatabaseSync(filePath);
  try {
    const row = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    return row.integrity_check;
  } finally {
    db.close();
  }
}
