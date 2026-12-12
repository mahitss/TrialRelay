import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readdirSync,
  lstatSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { verifyAuditChain, type AuditIntegrity } from "@trialrelay/application";
import type { AuditEvent } from "@trialrelay/domain";

import { backup, DatabaseSync } from "node:sqlite";

import { SQLITE_ACCEPTED_COLUMNS, SQLITE_SCHEMA_VERSION } from "./sqlite-schema.ts";

const REQUIRED_TABLES = Object.keys(SQLITE_ACCEPTED_COLUMNS);

const AUDIT_COLUMNS = `event_id AS eventId, tenant_id AS tenantId, site_id AS siteId, actor_id AS actorId,
  command_id AS commandId, operation, target_entity AS targetEntity,
  previous_version AS previousVersion, resulting_version AS resultingVersion,
  outcome, reason_code AS reasonCode, timestamp`;

export type SqliteFileCode =
  | "missing_database"
  | "permission_denied"
  | "invalid_backup"
  | "malformed_schema"
  | "unsupported_schema"
  | "integrity_failed"
  | "foreign_key_violation"
  | "invalid_audit_chain"
  | "domain_invariant";

export interface SqliteValidationFaults {
  /** Test seam. Throws `sqlite_validation_defect` after a read-only open. */
  readonly unexpected?: boolean;
  /** Test seam. Runs after the path check and before SQLite opens the file. */
  readonly beforeOpen?: () => void;
}

export type SqliteExitAfter =
  | "before-staging"
  | "during-staging"
  | "after-staging"
  | "after-marker"
  | "after-holding"
  | "after-installed"
  | "after-marker-removed"
  | "after-cleanup";

export type SqliteRestoreCode =
  | SqliteFileCode
  | "staging_failed"
  | "replacement_failed"
  | "post_install_failed"
  | "recovery_required"
  | "cleanup_failed"
  | "operation_busy"
  | "lock_not_owned";

export type SqliteRestoreResult =
  | { readonly outcome: "restored" }
  | { readonly outcome: "failed"; readonly code: SqliteRestoreCode };

export type SqliteBackupCode =
  | "backup_failed"
  | "validation_failed"
  | "promotion_failed"
  | "cleanup_failed"
  | "recovery_required"
  | "operation_busy"
  | "lock_not_owned";

export type SqliteBackupResult =
  | { readonly outcome: "promoted"; readonly pages: number }
  | { readonly outcome: "failed"; readonly code: SqliteBackupCode };

export interface SqliteRestoreFaults {
  readonly failStaging?: boolean;
  readonly failReplace?: boolean;
  readonly failPostInstall?: boolean;
  readonly failCleanup?: boolean;
  readonly exitAfter?: SqliteExitAfter;
  readonly beforeRelease?: (lockPath: string) => void;
  readonly beforeUnlink?: () => void;
}

export interface SqliteBackupOptions {
  readonly failProgress?: boolean;
  readonly exitAfter?: SqliteExitAfter;
  readonly beforeRelease?: (lockPath: string) => void;
  readonly beforeUnlink?: () => void;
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
      name === `${base}.tr-operation` ||
      name.startsWith(`${base}.tr-staging-`) ||
      name.startsWith(`${base}.tr-rejected-`),
  );
}

/**
 * Observes a database file. Opens with `readOnly: true`, so a missing path is
 * not created. Does not migrate or repair. Another process can still replace
 * the file between the existence check and the open; the result describes the
 * file SQLite actually opened.
 */
export function validateSqliteDatabase(
  filePath: string,
  faults: SqliteValidationFaults = {},
): SqliteFileCode | null {
  const presence = classifyPath(filePath);
  if (presence !== "file") {
    return presence;
  }
  faults.beforeOpen?.();
  let db: DatabaseSync;
  try {
    db = openImmutable(filePath);
  } catch (error) {
    return classifyOpenError(filePath, error);
  }
  try {
    if (faults.unexpected === true) {
      throw new Error("sqlite_validation_defect", { cause: new Error("injected") });
    }
    return inspectDatabase(db);
  } finally {
    db.close();
  }
}

function classifyPath(filePath: string): "file" | SqliteFileCode {
  try {
    const info = lstatSync(filePath);
    if (info.isSymbolicLink() || !info.isFile()) {
      return "invalid_backup";
    }
    return "file";
  } catch (error) {
    const code = nodeCode(error);
    if (code === "ENOENT") {
      return "missing_database";
    }
    if (code === "EACCES" || code === "EPERM") {
      return "permission_denied";
    }
    throw validationDefect(error);
  }
}

function openImmutable(filePath: string): DatabaseSync {
  const url = pathToFileURL(filePath);
  url.searchParams.set("immutable", "1");
  return new DatabaseSync(url, {
    readOnly: true,
    enableForeignKeyConstraints: true,
  });
}

function classifyOpenError(filePath: string, error: unknown): SqliteFileCode {
  const access = readAccess(filePath);
  if (access === "missing") {
    return "missing_database";
  }
  if (access === "denied") {
    return "permission_denied";
  }
  return classifiedSqlite(error) ?? "invalid_backup";
}

function readAccess(filePath: string): "ok" | "missing" | "denied" | "other" {
  let handle: number;
  try {
    handle = openSync(filePath, "r");
  } catch (error) {
    const code = nodeCode(error);
    if (code === "ENOENT") {
      return "missing";
    }
    if (code === "EACCES" || code === "EPERM") {
      return "denied";
    }
    return "other";
  }
  closeSync(handle);
  return "ok";
}

function inspectDatabase(db: DatabaseSync): SqliteFileCode | null {
  const integrity = integrityCode(db);
  if (integrity !== null) {
    return integrity;
  }
  const tables = tableNames(db);
  for (const table of REQUIRED_TABLES) {
    if (!tables.has(table)) {
      return "invalid_backup";
    }
  }
  const migrationColumns = columnShape(db, ["schema_migrations"]);
  if (migrationColumns !== null) {
    return migrationColumns;
  }
  const version = schemaVersion(db);
  if (version !== SQLITE_SCHEMA_VERSION) {
    return "unsupported_schema";
  }
  const shape = columnShape(db);
  if (shape !== null) {
    return shape;
  }
  if (foreignKeyViolations(db) > 0) {
    return "foreign_key_violation";
  }
  const audit = auditCode(db);
  if (audit !== null) {
    return audit;
  }
  return domainCode(db);
}

function integrityCode(db: DatabaseSync): SqliteFileCode | null {
  let integrity: string;
  try {
    const row = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    integrity = row.integrity_check;
  } catch (error) {
    return classifiedSqlite(error) ?? failDefect(error);
  }
  if (integrity !== "ok") {
    return "integrity_failed";
  }
  return null;
}

function schemaVersion(db: DatabaseSync): number | null {
  try {
    const versionRow = db
      .prepare("SELECT MAX(version) AS version FROM schema_migrations")
      .get() as { version: number | null };
    return versionRow.version;
  } catch (error) {
    return failDefect(error);
  }
}

function columnShape(db: DatabaseSync, only?: readonly string[]): SqliteFileCode | null {
  const entries = Object.entries(SQLITE_ACCEPTED_COLUMNS).filter(([table]) =>
    only === undefined ? true : only.includes(table),
  );
  for (const [table, columns] of entries) {
    let rows: unknown[];
    try {
      rows = db.prepare(`PRAGMA table_info(${table})`).all();
    } catch (error) {
      return classifiedSqlite(error) ?? failDefect(error);
    }
    const found = new Map<string, string>();
    for (const row of rows) {
      if (!isColumnInfo(row)) {
        throw validationDefect(new Error("sqlite_validation_defect"));
      }
      found.set(row.name, row.type.toUpperCase());
    }
    for (const column of columns) {
      if (found.get(column.name) !== column.type) {
        return "malformed_schema";
      }
    }
  }
  return null;
}

function foreignKeyViolations(db: DatabaseSync): number {
  try {
    return db.prepare("PRAGMA foreign_key_check").all().length;
  } catch (error) {
    return failDefect(error);
  }
}

function auditCode(db: DatabaseSync): SqliteFileCode | null {
  try {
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
  } catch (error) {
    return classifiedSqlite(error) ?? failDefect(error);
  }
}

function domainCode(db: DatabaseSync): SqliteFileCode | null {
  try {
    const violations = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM studies WHERE status != 'active' OR version < 1) +
          (SELECT COUNT(*) FROM sites WHERE status NOT IN ('registered', 'activated') OR version < 1) +
          (SELECT COUNT(*) FROM evidence WHERE state NOT IN ('submitted', 'accepted', 'rejected') OR version < 1) +
          (SELECT COUNT(*) FROM activations
            WHERE decision NOT IN ('activate', 'decline')
               OR readiness NOT IN ('ready', 'not_ready')
               OR version < 1) AS n`,
      )
      .get() as { n: number | bigint };
    const count = typeof violations.n === "bigint" ? Number(violations.n) : violations.n;
    if (count > 0) {
      return "domain_invariant";
    }
    return null;
  } catch (error) {
    return classifiedSqlite(error) ?? failDefect(error);
  }
}

function classifiedSqlite(error: unknown): SqliteFileCode | null {
  const message = error instanceof Error ? error.message : "";
  if (
    message.includes("malformed") ||
    message.includes("corrupt") ||
    message.includes("disk image")
  ) {
    return "integrity_failed";
  }
  if (message.includes("no such column") || message.includes("no such table")) {
    return "malformed_schema";
  }
  if (message.includes("not a database") || message.includes("file is not a database")) {
    return "invalid_backup";
  }
  if (nodeCode(error) === "EACCES" || nodeCode(error) === "EPERM") {
    return "permission_denied";
  }
  return null;
}

function failDefect(error: unknown): never {
  throw validationDefect(error);
}

function validationDefect(error: unknown): Error {
  if (error instanceof Error && error.message === "sqlite_validation_defect") {
    return error;
  }
  return new Error("sqlite_validation_defect", {
    cause: error instanceof Error ? error : new Error("sqlite_validation_defect"),
  });
}

function isColumnInfo(row: unknown): row is { name: string; type: string } {
  return (
    typeof row === "object" &&
    row !== null &&
    "name" in row &&
    "type" in row &&
    typeof row.name === "string" &&
    typeof row.type === "string"
  );
}

function nodeCode(error: unknown): string | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    return error.code;
  }
  return undefined;
}

export async function backupSqliteDatabase(
  sourcePath: string,
  destinationPath: string,
  options: SqliteBackupOptions = {},
): Promise<SqliteBackupResult> {
  const hold = acquireOperation(destinationPath, "backup");
  if (typeof hold === "string") {
    return { outcome: "failed", code: hold };
  }
  try {
    stop(options.exitAfter, "before-staging");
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
    stop(options.exitAfter, "after-staging");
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
    stop(options.exitAfter, "after-cleanup");
    return settle(
      destinationPath,
      hold.token,
      { outcome: "promoted" as const, pages },
      options.beforeRelease,
      options.beforeUnlink,
    );
  } finally {
    releaseOperation(destinationPath, hold.token);
  }
}

export async function restoreSqliteDatabase(
  backupPath: string,
  destinationPath: string,
  faults: SqliteRestoreFaults = {},
): Promise<SqliteRestoreResult> {
  const hold = acquireOperation(destinationPath, "restore");
  if (typeof hold === "string") {
    return { outcome: "failed", code: hold };
  }
  try {
    const result = await restoreHeld(backupPath, destinationPath, faults);
    return settle(destinationPath, hold.token, result, faults.beforeRelease, faults.beforeUnlink);
  } finally {
    releaseOperation(destinationPath, hold.token);
  }
}

async function restoreHeld(
  backupPath: string,
  destinationPath: string,
  faults: SqliteRestoreFaults,
): Promise<SqliteRestoreResult> {
  stop(faults.exitAfter, "before-staging");
  const sourceCode = validateSqliteDatabase(backupPath);
  if (sourceCode !== null) {
    return { outcome: "failed", code: sourceCode };
  }
  if (faults.failStaging === true) {
    return { outcome: "failed", code: "staging_failed" };
  }
  const staging = stagedPath(destinationPath);
  if (faults.exitAfter === "during-staging") {
    writeFileSync(staging, Buffer.alloc(32));
    process.exit(1);
  }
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
  stop(faults.exitAfter, "after-staging");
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
  stop(faults.exitAfter, "after-marker");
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
  stop(faults.exitAfter, "after-holding");
  try {
    renameSync(staging, destination);
  } catch {
    return { outcome: "failed", code: "recovery_required" };
  }
  stop(faults.exitAfter, "after-installed");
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
  stop(faults.exitAfter, "after-marker-removed");
  if (holding !== null && (faults.failCleanup === true || !removeOwned(holding))) {
    return { outcome: "failed", code: "cleanup_failed" };
  }
  stop(faults.exitAfter, "after-cleanup");
  return { outcome: "restored" };
}

const LOCK_MAGIC = "trialrelay-operation-lock-v1";

interface OperationHold {
  readonly token: string;
}

function acquireOperation(
  destination: string,
  kind: "backup" | "restore",
): OperationHold | "operation_busy" | "recovery_required" {
  const blockers = sqliteRecoveryBlockers(destination);
  const operation = `${path.basename(destination)}.tr-operation`;
  if (blockers.includes(operation)) {
    return "operation_busy";
  }
  if (blockers.length > 0) {
    return "recovery_required";
  }
  const token = randomBytes(32).toString("hex");
  const body = `${LOCK_MAGIC}\n${token}\n${String(process.pid)}\n${kind}\n`;
  try {
    writeFileSync(`${destination}.tr-operation`, body, { flag: "wx" });
  } catch {
    return "operation_busy";
  }
  return { token };
}

function releaseOperation(
  destination: string,
  token: string,
  beforeUnlink?: () => void,
): "released" | "missing" | "not_owned" {
  const file = `${destination}.tr-operation`;
  if (!ownsLock(file, token)) {
    return existsSync(file) ? "not_owned" : "missing";
  }
  beforeUnlink?.();
  if (!ownsLock(file, token)) {
    return "not_owned";
  }
  try {
    unlinkSync(file);
  } catch {
    return "not_owned";
  }
  return "released";
}

function ownsLock(file: string, token: string): boolean {
  if (!existsSync(file)) {
    return false;
  }
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return false;
  }
  const lines = text.split("\n");
  return lines[0] === LOCK_MAGIC && lines[1] === token;
}

function settle<T extends { readonly outcome: string }>(
  destination: string,
  token: string,
  result: T,
  beforeRelease?: (lockPath: string) => void,
  beforeUnlink?: () => void,
): T | { readonly outcome: "failed"; readonly code: "lock_not_owned" } {
  beforeRelease?.(`${destination}.tr-operation`);
  const released = releaseOperation(destination, token, beforeUnlink);
  if (released === "released") {
    return result;
  }
  if (result.outcome === "failed") {
    return result;
  }
  return { outcome: "failed", code: "lock_not_owned" };
}

function stop(actual: SqliteExitAfter | undefined, point: SqliteExitAfter): void {
  if (actual === point) {
    process.exit(1);
  }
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
