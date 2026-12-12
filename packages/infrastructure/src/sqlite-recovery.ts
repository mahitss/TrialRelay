import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { verifyAuditChain, type AuditIntegrity } from "@trialrelay/application";
import type { AuditEvent } from "@trialrelay/domain";

import { backup, DatabaseSync } from "node:sqlite";

import { SQLITE_SCHEMA_VERSION } from "./sqlite-schema.ts";

const REQUIRED_TABLES = [
  "schema_migrations",
  "sequences",
  "studies",
  "sites",
  "protocols",
  "amendments",
  "plans",
  "plan_obligations",
  "tasks",
  "evidence",
  "activations",
  "idempotency",
  "audits",
  "audit_links",
  "audit_meta",
] as const;

const AUDIT_COLUMNS = `event_id AS eventId, tenant_id AS tenantId, site_id AS siteId, actor_id AS actorId,
  command_id AS commandId, operation, target_entity AS targetEntity,
  previous_version AS previousVersion, resulting_version AS resultingVersion,
  outcome, reason_code AS reasonCode, timestamp`;

export type SqliteFileCode =
  | "invalid_backup"
  | "unsupported_schema"
  | "integrity_failed"
  | "foreign_key_violation"
  | "invalid_audit_chain";

export type SqliteRestoreCode =
  | SqliteFileCode
  | "staging_failed"
  | "replacement_failed"
  | "post_install_failed"
  | "recovery_required"
  | "cleanup_failed";

export type SqliteRestoreResult =
  | { readonly outcome: "restored" }
  | { readonly outcome: "failed"; readonly code: SqliteRestoreCode };

export type SqliteBackupCode =
  | "backup_failed"
  | "validation_failed"
  | "promotion_failed"
  | "cleanup_failed"
  | "recovery_required";

export type SqliteBackupResult =
  | { readonly outcome: "promoted"; readonly pages: number }
  | { readonly outcome: "failed"; readonly code: SqliteBackupCode };

export interface SqliteRestoreFaults {
  readonly failStaging?: boolean;
  readonly failReplace?: boolean;
  readonly failPostInstall?: boolean;
  readonly failCleanup?: boolean;
}

export interface SqliteBackupOptions {
  readonly failProgress?: boolean;
}

/**
 * Names beside `filePath` that mean a restore or backup promotion is unfinished.
 * Callers must not delete them.
 */
export function sqliteRecoveryBlockers(filePath: string): readonly string[] {
  const directory = path.dirname(filePath);
  const base = path.basename(filePath);
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return ["unlisted"];
  }
  return names.filter(
    (name) =>
      name === `${base}.tr-holding` ||
      name === `${base}.tr-installing` ||
      name.startsWith(`${base}.tr-staging-`) ||
      name.startsWith(`${base}.tr-rejected-`),
  );
}

/** Read-only acceptance check. Does not migrate and does not modify the file. */
export function validateSqliteDatabase(filePath: string): SqliteFileCode | null {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(filePath);
  } catch {
    return "invalid_backup";
  }
  try {
    let integrity: string;
    try {
      const row = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
      integrity = row.integrity_check;
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("malformed") || message.includes("corrupt")) {
        return "integrity_failed";
      }
      return "invalid_backup";
    }
    if (integrity !== "ok") {
      return "integrity_failed";
    }
    const tables = tableNames(db);
    for (const table of REQUIRED_TABLES) {
      if (!tables.has(table)) {
        return "invalid_backup";
      }
    }
    const versionRow = db
      .prepare("SELECT MAX(version) AS version FROM schema_migrations")
      .get() as {
      version: number | null;
    };
    if (versionRow.version !== SQLITE_SCHEMA_VERSION) {
      return "unsupported_schema";
    }
    db.exec("PRAGMA foreign_keys = ON");
    if (db.prepare("PRAGMA foreign_key_check").all().length > 0) {
      return "foreign_key_violation";
    }
    const meta = db.prepare("SELECT algorithm, genesis FROM audit_meta WHERE id = 1").get() as
      { algorithm: string; genesis: string } | undefined;
    if (meta === undefined || meta.algorithm !== "sha256") {
      return "invalid_audit_chain";
    }
    const events = db
      .prepare(`SELECT ${AUDIT_COLUMNS} FROM audits ORDER BY position`)
      .all()
      .map((row) => row as AuditEvent);
    const entries = db
      .prepare(
        `SELECT event_id AS eventId, previous_hash AS previousHash, hash
         FROM audit_links ORDER BY position`,
      )
      .all()
      .map((row) => row as AuditIntegrity["entries"][number]);
    const chain = verifyAuditChain(events, {
      algorithm: "sha256",
      genesis: meta.genesis,
      entries,
    });
    if (chain !== null) {
      return "invalid_audit_chain";
    }
    return null;
  } finally {
    db.close();
  }
}

export async function backupSqliteDatabase(
  sourcePath: string,
  destinationPath: string,
  options: SqliteBackupOptions = {},
): Promise<SqliteBackupResult> {
  if (sqliteRecoveryBlockers(destinationPath).length > 0) {
    return { outcome: "failed", code: "recovery_required" };
  }
  const staging = stagedPath(destinationPath);
  let source: DatabaseSync | undefined;
  let pages: number;
  try {
    source = new DatabaseSync(sourcePath);
    source.exec("PRAGMA busy_timeout = 5000");
    pages = await backup(source, staging, {
      rate: options.failProgress === true ? 1 : 100,
      progress() {
        if (options.failProgress === true) {
          throw new Error("backup_interrupted");
        }
      },
    });
  } catch {
    removeOwned(staging);
    return { outcome: "failed", code: "backup_failed" };
  } finally {
    closeQuietly(source);
  }
  const staged = validateSqliteDatabase(staging);
  if (staged !== null) {
    if (!removeOwned(staging)) {
      return { outcome: "failed", code: "recovery_required" };
    }
    return { outcome: "failed", code: "validation_failed" };
  }
  const installed = installStaged(staging, destinationPath, {});
  if (installed.outcome === "failed") {
    if (installed.code === "replacement_failed") {
      return { outcome: "failed", code: "promotion_failed" };
    }
    if (installed.code === "cleanup_failed" || installed.code === "recovery_required") {
      return { outcome: "failed", code: installed.code };
    }
    return { outcome: "failed", code: "validation_failed" };
  }
  return { outcome: "promoted", pages };
}

export async function restoreSqliteDatabase(
  backupPath: string,
  destinationPath: string,
  faults: SqliteRestoreFaults = {},
): Promise<SqliteRestoreResult> {
  if (sqliteRecoveryBlockers(destinationPath).length > 0) {
    return { outcome: "failed", code: "recovery_required" };
  }
  const sourceCode = validateSqliteDatabase(backupPath);
  if (sourceCode !== null) {
    return { outcome: "failed", code: sourceCode };
  }
  if (faults.failStaging === true) {
    return { outcome: "failed", code: "staging_failed" };
  }
  const staging = stagedPath(destinationPath);
  let source: DatabaseSync | undefined;
  try {
    source = new DatabaseSync(backupPath);
    source.exec("PRAGMA busy_timeout = 5000");
    await backup(source, staging);
  } catch {
    removeOwned(staging);
    return { outcome: "failed", code: "staging_failed" };
  } finally {
    closeQuietly(source);
  }
  const stagedCode = validateSqliteDatabase(staging);
  if (stagedCode !== null) {
    if (!removeOwned(staging)) {
      return { outcome: "failed", code: "recovery_required" };
    }
    return { outcome: "failed", code: stagedCode };
  }
  return installStaged(staging, destinationPath, faults);
}

function installStaged(
  staging: string,
  destination: string,
  faults: SqliteRestoreFaults,
): SqliteRestoreResult {
  const marker = `${destination}.tr-installing`;
  const holding = `${destination}.tr-holding`;
  try {
    writeFileSync(marker, "restore\n", { flag: "wx" });
  } catch {
    removeOwned(staging);
    return { outcome: "failed", code: "staging_failed" };
  }
  if (faults.failReplace === true) {
    const markerGone = removeOwned(marker);
    const stagingGone = removeOwned(staging);
    if (!markerGone || !stagingGone) {
      return { outcome: "failed", code: "recovery_required" };
    }
    return { outcome: "failed", code: "replacement_failed" };
  }
  if (!existsSync(destination)) {
    try {
      renameSync(staging, destination);
    } catch {
      removeOwned(marker);
      return { outcome: "failed", code: "replacement_failed" };
    }
    return finishInstall(destination, marker, null, faults);
  }
  try {
    renameSync(destination, holding);
  } catch {
    removeOwned(marker);
    removeOwned(staging);
    return { outcome: "failed", code: "replacement_failed" };
  }
  try {
    renameSync(staging, destination);
  } catch {
    return { outcome: "failed", code: "recovery_required" };
  }
  return finishInstall(destination, marker, holding, faults);
}

function finishInstall(
  destination: string,
  marker: string,
  holding: string | null,
  faults: SqliteRestoreFaults,
): SqliteRestoreResult {
  const problem =
    faults.failPostInstall === true ? "post_install_failed" : validateSqliteDatabase(destination);
  if (problem !== null) {
    const rejected = `${destination}.tr-rejected-${randomBytes(8).toString("hex")}`;
    try {
      renameSync(destination, rejected);
      if (holding !== null) {
        renameSync(holding, destination);
      }
    } catch {
      return { outcome: "failed", code: "recovery_required" };
    }
    removeOwned(marker);
    return {
      outcome: "failed",
      code: problem === "post_install_failed" ? "post_install_failed" : problem,
    };
  }
  if (!removeOwned(marker)) {
    return { outcome: "failed", code: "cleanup_failed" };
  }
  if (holding !== null && (faults.failCleanup === true || !removeOwned(holding))) {
    return { outcome: "failed", code: "cleanup_failed" };
  }
  return { outcome: "restored" };
}

function stagedPath(destination: string): string {
  return `${destination}.tr-staging-${randomBytes(8).toString("hex")}`;
}

function tableNames(db: DatabaseSync): Set<string> {
  const names = new Set<string>();
  for (const row of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) {
    if (typeof row === "object" && row !== null && "name" in row && typeof row.name === "string") {
      names.add(row.name);
    }
  }
  return names;
}

function removeOwned(filePath: string): boolean {
  if (!existsSync(filePath)) {
    return true;
  }
  try {
    unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}

function closeQuietly(db: DatabaseSync | undefined): void {
  if (db === undefined) {
    return;
  }
  try {
    db.close();
  } catch {
    return;
  }
}
