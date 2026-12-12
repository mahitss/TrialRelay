import type { AuditEvent } from "@trialrelay/domain";
import {
  emptyAuditIntegrity,
  extendAuditChain,
  verifyAuditChain,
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

import { sqliteRecoveryBlockers } from "./sqlite-recovery.ts";
import { SQLITE_MIGRATION_V1, SQLITE_SCHEMA_VERSION } from "./sqlite-schema.ts";

export type SqliteConnectionState = "open" | "closing" | "closed" | "unusable";

export type SqliteShutdownResult =
  | { readonly outcome: "closed" }
  | { readonly outcome: "already_closed" }
  | { readonly outcome: "drain_timeout" }
  | { readonly outcome: "unusable" };

export interface SqliteFaults {
  readonly failNextAuditAppend?: boolean;
  readonly failNextIdempotencyWrite?: boolean;
  readonly failBeforeCommit?: boolean;
  readonly failCommit?: "before" | "after";
  readonly failRollback?: boolean;
  readonly failAfterAuditRow?: boolean;
}

export type MigrationExit = "before-begin" | "after-begin" | "before-commit" | "after-commit";

export interface SqliteOpenOptions {
  readonly failTenantMigration?: boolean;
  readonly exitMigrationAt?: MigrationExit;
}

export interface SqliteOperationalDatabase {
  transact<T>(work: (tx: UnitOfWork) => Promise<T> | T): Promise<T>;
  close(): void;
  closeGracefully(timeoutMs?: number): Promise<SqliteShutdownResult>;
  shutdownFinished(): Promise<SqliteShutdownResult>;
  setFaults(faults: SqliteFaults): void;
  connectionState(): SqliteConnectionState;
}

export function openSqliteDatabase(
  filePath: string,
  options: SqliteOpenOptions = {},
): SqliteOperationalDatabase {
  if (sqliteRecoveryBlockers(filePath).length > 0) {
    throw new Error("sqlite_recovery_required");
  }
  const db = new DatabaseSync(filePath);
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA journal_mode = WAL");
  migrate(db, options.failTenantMigration === true, options.exitMigrationAt);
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

function migrate(
  db: DatabaseSync,
  failTenantMigration: boolean,
  exitMigrationAt?: MigrationExit,
): void {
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
  if (current === 1) {
    applyTenantMigration(db, failTenantMigration, exitMigrationAt);
    return;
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
      1,
      new Date().toISOString(),
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  if (currentVersion(db) === 1) {
    applyTenantMigration(db, failTenantMigration, exitMigrationAt);
  }
}

function assertTenantConsistency(db: DatabaseSync): void {
  const checks = [
    `SELECT COUNT(*) AS n FROM sites s LEFT JOIN studies st
      ON st.tenant_id = s.tenant_id AND st.id = s.study_id WHERE st.id IS NULL`,
    `SELECT COUNT(*) AS n FROM protocols p LEFT JOIN studies st
      ON st.tenant_id = p.tenant_id AND st.id = p.study_id WHERE st.id IS NULL`,
    `SELECT COUNT(*) AS n FROM amendments a JOIN protocols p ON p.id = a.protocol_id
      WHERE p.tenant_id != a.tenant_id OR p.study_id != a.study_id`,
    `SELECT COUNT(*) AS n FROM plans pl LEFT JOIN amendments a
      ON a.tenant_id = pl.tenant_id AND a.id = pl.amendment_id WHERE a.id IS NULL`,
    `SELECT COUNT(*) AS n FROM tasks t
      LEFT JOIN sites s ON s.tenant_id = t.tenant_id AND s.id = t.site_id AND s.study_id = t.study_id
      WHERE s.id IS NULL`,
    `SELECT COUNT(*) AS n FROM tasks t
      LEFT JOIN amendments a ON a.tenant_id = t.tenant_id AND a.id = t.amendment_id AND a.study_id = t.study_id
      WHERE a.id IS NULL`,
    `SELECT COUNT(*) AS n FROM evidence e
      LEFT JOIN tasks t ON t.tenant_id = e.tenant_id AND t.id = e.task_id AND t.site_id = e.site_id
      WHERE t.id IS NULL`,
    `SELECT COUNT(*) AS n FROM activations a
      LEFT JOIN sites s ON s.tenant_id = a.tenant_id AND s.id = a.site_id AND s.study_id = a.study_id
      WHERE s.id IS NULL`,
  ];
  for (const sql of checks) {
    const row = db.prepare(sql).get() as { n: number };
    if (row.n !== 0) {
      throw new Error("sqlite_migration_inconsistent");
    }
  }
}

function applyTenantMigration(
  db: DatabaseSync,
  fail: boolean,
  exitMigrationAt?: MigrationExit,
): void {
  assertTenantConsistency(db);
  if (exitMigrationAt === "before-begin") {
    process.exit(1);
  }
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec("BEGIN IMMEDIATE");
  if (exitMigrationAt === "after-begin") {
    process.exit(1);
  }
  try {
    if (fail) {
      throw new Error("sqlite_migration_interrupted");
    }
    db.exec(TENANT_REBUILD);
    db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?)").run(
      new Date().toISOString(),
    );
    if (exitMigrationAt === "before-commit") {
      process.exit(1);
    }
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) {
      db.exec("ROLLBACK");
    }
    throw error;
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
  if (exitMigrationAt === "after-commit") {
    process.exit(1);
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
  private phase: SqliteConnectionState = "open";
  private emergency = false;
  private finished: Promise<SqliteShutdownResult> | null = null;
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  setFaults(faults: SqliteFaults): void {
    this.faults = faults;
  }

  connectionState(): SqliteConnectionState {
    return this.phase;
  }

  /**
   * Emergency close. Rolls back an open transaction and closes the handle.
   * A suspended callback is not cancelled; its later database call fails and
   * the transaction promise rejects. This is not graceful shutdown.
   */
  close(): void {
    if (this.phase === "closed") {
      return;
    }
    this.emergency = true;
    if (this.phase === "open") {
      this.phase = "closing";
    }
    if (this.db.isOpen && transactionFlag(this.db) === true) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        this.phase = "unusable";
        return;
      }
    }
    if (this.db.isOpen && transactionFlag(this.db) === true) {
      this.phase = "unusable";
      return;
    }
    if (this.db.isOpen) {
      try {
        this.db.close();
      } catch {
        this.phase = "unusable";
        return;
      }
    }
    this.phase = "closed";
  }

  closeGracefully(timeoutMs?: number): Promise<SqliteShutdownResult> {
    if (this.phase === "closed") {
      return Promise.resolve({ outcome: "already_closed" });
    }
    if (this.phase === "unusable") {
      return Promise.resolve({ outcome: "unusable" });
    }
    if (this.finished === null) {
      this.phase = "closing";
      const drain = this.chain;
      this.finished = drain.then(() => this.finishClose());
    }
    const finished = this.finished;
    if (timeoutMs === undefined) {
      return finished;
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve({ outcome: "drain_timeout" });
      }, timeoutMs);
      finished.then(
        (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        () => {
          clearTimeout(timer);
          resolve({ outcome: "unusable" });
        },
      );
    });
  }

  shutdownFinished(): Promise<SqliteShutdownResult> {
    if (this.finished === null) {
      return Promise.resolve(
        this.phase === "closed" ? { outcome: "already_closed" } : { outcome: "unusable" },
      );
    }
    return this.finished;
  }

  transact<T>(work: (tx: UnitOfWork) => Promise<T> | T): Promise<T> {
    if (this.phase !== "open") {
      const code = this.phase === "closing" ? "sqlite_shutting_down" : "sqlite_connection_unusable";
      return Promise.reject(new Error(code));
    }
    const run = this.chain.then(() => {
      if (
        this.emergency ||
        !this.db.isOpen ||
        this.phase === "closed" ||
        this.phase === "unusable"
      ) {
        throw new Error("sqlite_connection_unusable");
      }
      if (transactionFlag(this.db) === true) {
        throw new Error("sqlite_transaction_active");
      }
      this.db.exec("BEGIN IMMEDIATE");
      if (transactionFlag(this.db) !== true) {
        this.phase = "unusable";
        throw new Error("sqlite_commit_unknown");
      }
      const tx = new SqliteUnit(this.db, this.faults);
      const faults = this.faults;
      this.faults = {};
      return Promise.resolve()
        .then(() => work(tx))
        .then((result) => {
          if (faults.failBeforeCommit === true) {
            throw new Error("sqlite_commit_aborted");
          }
          this.commit(faults);
          return result;
        })
        .catch((error: unknown) => {
          this.recover(faults);
          throw error;
        });
    });
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private commit(faults: SqliteFaults): void {
    if (faults.failCommit === "before") {
      throw new Error("sqlite_commit_failed");
    }
    try {
      this.db.exec("COMMIT");
    } catch (error) {
      const active = transactionFlag(this.db);
      if (active === true) {
        this.rollback(faults);
        throw error;
      }
      if (active === false) {
        throw new Error("sqlite_commit_acknowledged", { cause: error });
      }
      this.phase = "unusable";
      throw new Error("sqlite_commit_unknown", { cause: error });
    }
    if (faults.failCommit === "after") {
      throw new Error("sqlite_commit_acknowledged");
    }
    if (transactionFlag(this.db) === true) {
      this.phase = "unusable";
      throw new Error("sqlite_commit_unknown");
    }
  }

  private finishClose(): SqliteShutdownResult {
    if (this.phase === "unusable" || (this.db.isOpen && transactionFlag(this.db) === true)) {
      this.phase = "unusable";
      return { outcome: "unusable" };
    }
    if (!this.db.isOpen) {
      this.phase = "closed";
      return { outcome: "already_closed" };
    }
    try {
      this.db.close();
    } catch {
      this.phase = "unusable";
      return { outcome: "unusable" };
    }
    this.phase = "closed";
    return { outcome: "closed" };
  }

  private recover(faults: SqliteFaults): void {
    if (!this.db.isOpen) {
      this.phase = "unusable";
      return;
    }
    if (transactionFlag(this.db) !== true) {
      return;
    }
    this.rollback(faults);
  }

  private rollback(faults: SqliteFaults): void {
    if (faults.failRollback === true) {
      this.phase = "unusable";
      throw new Error("sqlite_rollback_failed");
    }
    try {
      this.db.exec("ROLLBACK");
    } catch {
      this.phase = "unusable";
      throw new Error("sqlite_rollback_failed");
    }
    if (transactionFlag(this.db) === true) {
      this.phase = "unusable";
      throw new Error("sqlite_rollback_failed");
    }
  }
}

function transactionFlag(db: DatabaseSync): boolean | undefined {
  return db.isTransaction;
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
    if (this.faults.failAfterAuditRow === true) {
      throw new Error("audit_link_failed");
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
      `INSERT INTO plan_obligations (plan_id, tenant_id, position, code, mandatory) VALUES (?, ?, ?, ?, ?)`,
    );
    record.obligations.forEach((obligation, index) => {
      insert.run(record.id, record.tenantId, index, obligation.code, obligation.mandatory ? 1 : 0);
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

const TENANT_REBUILD = `
CREATE TABLE studies_v2 (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  code TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
INSERT INTO studies_v2 SELECT id, tenant_id, code, status, version, created_by FROM studies;
CREATE TABLE sites_v2 (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  study_id TEXT NOT NULL,
  code TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, study_id),
  UNIQUE (study_id, code),
  FOREIGN KEY (tenant_id, study_id) REFERENCES studies_v2(tenant_id, id) ON DELETE RESTRICT
);
INSERT INTO sites_v2 SELECT id, tenant_id, study_id, code, status, version FROM sites;
CREATE TABLE protocols_v2 (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  study_id TEXT NOT NULL,
  label TEXT NOT NULL,
  version INTEGER NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, study_id),
  FOREIGN KEY (tenant_id, study_id) REFERENCES studies_v2(tenant_id, id) ON DELETE RESTRICT
);
INSERT INTO protocols_v2 SELECT id, tenant_id, study_id, label, version FROM protocols;
CREATE TABLE amendments_v2 (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  study_id TEXT NOT NULL,
  protocol_id TEXT NOT NULL,
  code TEXT NOT NULL,
  version INTEGER NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, study_id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, study_id) REFERENCES studies_v2(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, protocol_id, study_id) REFERENCES protocols_v2(tenant_id, id, study_id) ON DELETE RESTRICT
);
INSERT INTO amendments_v2 SELECT id, tenant_id, study_id, protocol_id, code, version FROM amendments;
CREATE TABLE plans_v2 (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  amendment_id TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER NOT NULL,
  approved_by TEXT,
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  UNIQUE (amendment_id),
  FOREIGN KEY (tenant_id, amendment_id) REFERENCES amendments_v2(tenant_id, id) ON DELETE RESTRICT
);
INSERT INTO plans_v2 SELECT id, tenant_id, amendment_id, status, version, approved_by FROM plans;
CREATE TABLE plan_obligations_v2 (
  plan_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  code TEXT NOT NULL,
  mandatory INTEGER NOT NULL,
  PRIMARY KEY (plan_id, code),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES plans_v2(tenant_id, id) ON DELETE RESTRICT
);
INSERT INTO plan_obligations_v2 (plan_id, tenant_id, position, code, mandatory)
  SELECT o.plan_id, p.tenant_id, o.position, o.code, o.mandatory
  FROM plan_obligations o JOIN plans p ON p.id = o.plan_id;
CREATE TABLE tasks_v2 (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  study_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  amendment_id TEXT NOT NULL,
  obligation_code TEXT NOT NULL,
  version INTEGER NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, study_id),
  UNIQUE (tenant_id, id, site_id),
  UNIQUE (site_id, amendment_id, obligation_code),
  FOREIGN KEY (tenant_id, study_id) REFERENCES studies_v2(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, site_id, study_id) REFERENCES sites_v2(tenant_id, id, study_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, amendment_id, study_id) REFERENCES amendments_v2(tenant_id, id, study_id) ON DELETE RESTRICT
);
INSERT INTO tasks_v2 SELECT id, tenant_id, study_id, site_id, amendment_id, obligation_code, version FROM tasks;
CREATE TABLE evidence_v2 (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  state TEXT NOT NULL,
  version INTEGER NOT NULL,
  submitted_by TEXT,
  reviewed_by TEXT,
  rejection_reason TEXT,
  PRIMARY KEY (id),
  UNIQUE (task_id),
  FOREIGN KEY (tenant_id, site_id) REFERENCES sites_v2(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, task_id, site_id) REFERENCES tasks_v2(tenant_id, id, site_id) ON DELETE RESTRICT
);
INSERT INTO evidence_v2
  SELECT id, tenant_id, site_id, task_id, state, version, submitted_by, reviewed_by, rejection_reason FROM evidence;
CREATE TABLE activations_v2 (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  study_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  amendment_id TEXT NOT NULL,
  decision TEXT NOT NULL,
  readiness TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (id),
  FOREIGN KEY (tenant_id, study_id) REFERENCES studies_v2(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, site_id, study_id) REFERENCES sites_v2(tenant_id, id, study_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, amendment_id, study_id) REFERENCES amendments_v2(tenant_id, id, study_id) ON DELETE RESTRICT
);
INSERT INTO activations_v2
  SELECT id, tenant_id, study_id, site_id, amendment_id, decision, readiness, actor_id, reason_code, version, created_at
  FROM activations;
DROP TABLE evidence;
DROP TABLE activations;
DROP TABLE tasks;
DROP TABLE plan_obligations;
DROP TABLE plans;
DROP TABLE amendments;
DROP TABLE protocols;
DROP TABLE sites;
DROP TABLE studies;
ALTER TABLE studies_v2 RENAME TO studies;
ALTER TABLE sites_v2 RENAME TO sites;
ALTER TABLE protocols_v2 RENAME TO protocols;
ALTER TABLE amendments_v2 RENAME TO amendments;
ALTER TABLE plans_v2 RENAME TO plans;
ALTER TABLE plan_obligations_v2 RENAME TO plan_obligations;
ALTER TABLE tasks_v2 RENAME TO tasks;
ALTER TABLE evidence_v2 RENAME TO evidence;
ALTER TABLE activations_v2 RENAME TO activations;
`;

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

export interface SqliteSnapshot {
  readonly schemaVersion: number;
  readonly studies: number;
  readonly idempotency: number;
  readonly audits: number;
  readonly integrity: string;
  readonly auditChainOk: boolean;
  readonly foreignKeyViolations: number;
}

export function inspectSqliteDatabase(filePath: string): SqliteSnapshot {
  const integrity = sqliteIntegrityCheck(filePath);
  const db = new DatabaseSync(filePath);
  try {
    db.exec("PRAGMA foreign_keys = ON");
    const versionRow = db
      .prepare("SELECT MAX(version) AS version FROM schema_migrations")
      .get() as {
      version: number | null;
    };
    const events = db
      .prepare(`SELECT ${AUDIT_COLUMNS} FROM audits ORDER BY position`)
      .all()
      .map((row) => auditOf(row));
    const meta = db.prepare("SELECT algorithm, genesis FROM audit_meta WHERE id = 1").get() as
      { algorithm: "sha256"; genesis: string } | undefined;
    const entries =
      meta === undefined
        ? []
        : db
            .prepare(
              `SELECT event_id AS eventId, previous_hash AS previousHash, hash
               FROM audit_links ORDER BY position`,
            )
            .all()
            .map((row) => row as AuditIntegrity["entries"][number]);
    const chain =
      meta === undefined
        ? { code: "audit_chain_gap" }
        : verifyAuditChain(events, {
            algorithm: meta.algorithm,
            genesis: meta.genesis,
            entries,
          });
    return {
      schemaVersion: versionRow.version ?? 0,
      studies: counted(db.prepare("SELECT COUNT(*) AS n FROM studies").get()),
      idempotency: counted(db.prepare("SELECT COUNT(*) AS n FROM idempotency").get()),
      audits: events.length,
      integrity,
      auditChainOk: chain === null,
      foreignKeyViolations: db.prepare("PRAGMA foreign_key_check").all().length,
    };
  } finally {
    db.close();
  }
}

function counted(row: unknown): number {
  if (typeof row !== "object" || row === null || !("n" in row)) {
    throw new Error("sqlite_backup_corrupt");
  }
  const value = row.n;
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  throw new Error("sqlite_backup_corrupt");
}
