import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { permissionsForRole } from "@trialrelay/domain";
import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import {
  backupSqliteDatabase,
  openSqliteDatabase,
  restoreSqliteDatabase,
  validateSqliteDatabase,
} from "@trialrelay/infrastructure";
import {
  SQLITE_ACCEPTED_COLUMNS,
  SQLITE_MIGRATION_V1,
} from "../../packages/infrastructure/src/sqlite-schema.ts";
import { DatabaseSync } from "node:sqlite";

const tenant = "tnt_m0092tenant1";

function directory(): string {
  return mkdtempSync(path.join(tmpdir(), "trialrelay-m0092-"));
}

function digest(filePath: string): string | null {
  if (!existsSync(filePath)) {
    return null;
  }
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function names(dir: string): string[] {
  return readdirSync(dir).sort();
}

async function validFile(dir: string): Promise<string> {
  const filePath = path.join(dir, "operational.sqlite");
  const permissions = permissionsForRole("study_operator");
  if (permissions === null) {
    throw new Error("missing role");
  }
  const database = openSqliteDatabase(filePath);
  const created = await new OperationalService(database).createStudy(
    createLocalTestExecutionContext({
      actorId: "actr_operator01",
      actorType: "human",
      tenantId: tenant,
      siteId: null,
      permissions,
      correlationId: "cor_m0092test01",
    }),
    { code: "m0092-aurora", idempotencyKey: "idem_m0092bak001" },
  );
  assert.equal(created.outcome, "applied");
  database.close();
  return filePath;
}

function reshapeStudies(
  filePath: string,
  versionType: "INTEGER" | "TEXT",
  keepCreatedBy: boolean,
): void {
  const db = new DatabaseSync(filePath);
  db.exec("PRAGMA foreign_keys = OFF");
  const created = keepCreatedBy ? "created_by TEXT NOT NULL," : "";
  const createdSelect = keepCreatedBy ? ", created_by" : "";
  db.exec(`CREATE TABLE studies_shape (
    id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    code TEXT NOT NULL,
    status TEXT NOT NULL,
    version ${versionType} NOT NULL,
    ${created}
    PRIMARY KEY (id)
  )`);
  db.exec(
    `INSERT INTO studies_shape (id, tenant_id, code, status, version${createdSelect})
     SELECT id, tenant_id, code, status, version${createdSelect} FROM studies`,
  );
  db.exec("DROP TABLE studies");
  db.exec("ALTER TABLE studies_shape RENAME TO studies");
  db.close();
}

test("read-only validation accepts version 2 and does not create or change files", async () => {
  const dir = directory();
  const filePath = await validFile(dir);
  const before = digest(filePath);
  const listing = names(dir);
  assert.equal(validateSqliteDatabase(filePath), null);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    assert.equal(validateSqliteDatabase(filePath), null);
  }
  assert.equal(digest(filePath), before);
  assert.deepEqual(names(dir), listing);
  const again = new DatabaseSync(filePath);
  again.close();
  unlinkSync(filePath);

  const missing = path.join(dir, "missing.sqlite");
  assert.equal(validateSqliteDatabase(missing), "missing_database");
  assert.equal(existsSync(missing), false);

  const empty = path.join(dir, "empty.sqlite");
  writeFileSync(empty, Buffer.alloc(0));
  const emptyHash = digest(empty);
  assert.equal(validateSqliteDatabase(empty), "invalid_backup");
  assert.equal(digest(empty), emptyHash);

  const blank = path.join(dir, "blank.sqlite");
  const created = new DatabaseSync(blank);
  created.close();
  const blankHash = digest(blank);
  assert.equal(validateSqliteDatabase(blank), "invalid_backup");
  assert.equal(digest(blank), blankHash);

  assert.equal(validateSqliteDatabase(dir), "invalid_backup");
  assert.equal(existsSync(dir), true);
});

test("schema, audit, and foreign-key defects stay typed and do not change bytes", async () => {
  const dir = directory();
  const filePath = await validFile(dir);
  const backup = path.join(dir, "backup.sqlite");
  const promoted = await backupSqliteDatabase(filePath, backup);
  assert.equal(promoted.outcome, "promoted");

  const versionOne = path.join(dir, "version-one.sqlite");
  const versionDb = new DatabaseSync(versionOne);
  versionDb.exec(SQLITE_MIGRATION_V1);
  versionDb.exec(
    "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  versionDb.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)").run("x");
  versionDb.close();
  const versionOneHash = digest(versionOne);
  assert.equal(validateSqliteDatabase(versionOne), "unsupported_schema");
  assert.equal(digest(versionOne), versionOneHash);

  const versionThree = path.join(dir, "version-three.sqlite");
  const copied = readFileSync(backup);
  writeFileSync(versionThree, copied);
  const planted = new DatabaseSync(versionThree);
  planted.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (3, ?)").run("x");
  planted.close();
  const versionThreeHash = digest(versionThree);
  assert.equal(validateSqliteDatabase(versionThree), "unsupported_schema");
  assert.equal(digest(versionThree), versionThreeHash);

  const missingColumn = path.join(dir, "missing-column.sqlite");
  writeFileSync(missingColumn, readFileSync(backup));
  reshapeStudies(missingColumn, "INTEGER", false);
  const missingColumnHash = digest(missingColumn);
  assert.equal(validateSqliteDatabase(missingColumn), "malformed_schema");
  assert.equal(digest(missingColumn), missingColumnHash);

  const wrongType = path.join(dir, "wrong-type.sqlite");
  writeFileSync(wrongType, readFileSync(backup));
  reshapeStudies(wrongType, "TEXT", true);
  const wrongTypeHash = digest(wrongType);
  assert.equal(validateSqliteDatabase(wrongType), "malformed_schema");
  assert.equal(digest(wrongType), wrongTypeHash);

  const algorithm = path.join(dir, "algorithm.sqlite");
  writeFileSync(algorithm, readFileSync(backup));
  const algorithmDb = new DatabaseSync(algorithm);
  algorithmDb.prepare("UPDATE audit_meta SET algorithm = 'md5'").run();
  algorithmDb.close();
  const algorithmHash = digest(algorithm);
  assert.equal(validateSqliteDatabase(algorithm), "invalid_audit_chain");
  assert.equal(digest(algorithm), algorithmHash);

  const meta = path.join(dir, "meta.sqlite");
  writeFileSync(meta, readFileSync(backup));
  const metaDb = new DatabaseSync(meta);
  metaDb.exec("DELETE FROM audit_meta");
  metaDb.close();
  assert.equal(validateSqliteDatabase(meta), "invalid_audit_chain");

  const links = path.join(dir, "links.sqlite");
  writeFileSync(links, readFileSync(backup));
  const linkDb = new DatabaseSync(links);
  linkDb.exec("DELETE FROM audit_links");
  linkDb.close();
  assert.equal(validateSqliteDatabase(links), "invalid_audit_chain");

  const stale = path.join(dir, "stale.sqlite");
  writeFileSync(stale, readFileSync(backup));
  const staleDb = new DatabaseSync(stale);
  staleDb.prepare("UPDATE audits SET outcome = 'denied' WHERE position = 1").run();
  staleDb.close();
  assert.equal(validateSqliteDatabase(stale), "invalid_audit_chain");

  const crossed = path.join(dir, "crossed.sqlite");
  writeFileSync(crossed, readFileSync(backup));
  const crossDb = new DatabaseSync(crossed);
  crossDb.exec("PRAGMA foreign_keys = OFF");
  crossDb
    .prepare(
      `INSERT INTO sites (id, tenant_id, study_id, code, status, version)
       VALUES ('site_m0092fk00001', ?, 'stdy_missing000001', 'north', 'registered', 1)`,
    )
    .run(tenant);
  crossDb.close();
  assert.equal(validateSqliteDatabase(crossed), "foreign_key_violation");

  const truncated = path.join(dir, "cut.sqlite");
  writeFileSync(truncated, readFileSync(backup).subarray(0, 500));
  const truncatedHash = digest(truncated);
  assert.equal(validateSqliteDatabase(truncated), "integrity_failed");
  assert.equal(digest(truncated), truncatedHash);
});

test("failed validation preserves the destination, the previous backup, and sidecars", async () => {
  const dir = directory();
  const destination = await validFile(dir);
  const destinationHash = digest(destination);
  const backup = path.join(dir, "backup.sqlite");
  assert.equal((await backupSqliteDatabase(destination, backup)).outcome, "promoted");
  const backupHash = digest(backup);
  const missing = path.join(dir, "absent.sqlite");
  const missingRestore = await restoreSqliteDatabase(missing, destination);
  assert.deepEqual(missingRestore, { outcome: "failed", code: "missing_database" });
  assert.equal(existsSync(missing), false);
  assert.equal(digest(destination), destinationHash);

  const holding = `${destination}.tr-holding`;
  writeFileSync(holding, "keep");
  const marker = `${destination}.tr-installing`;
  writeFileSync(marker, "restore\n");
  assert.equal(validateSqliteDatabase(destination), null);
  assert.equal(readFileSync(holding).toString("utf8"), "keep");
  assert.equal(readFileSync(marker).toString("utf8"), "restore\n");
  const blocked = await restoreSqliteDatabase(backup, destination);
  assert.deepEqual(blocked, { outcome: "failed", code: "recovery_required" });
  assert.equal(digest(destination), destinationHash);

  const broken = path.join(dir, "broken.sqlite");
  writeFileSync(broken, readFileSync(backup));
  reshapeStudies(broken, "INTEGER", false);
  const brokenHash = digest(broken);
  const promoted = await backupSqliteDatabase(broken, backup);
  assert.deepEqual(promoted, { outcome: "failed", code: "validation_failed" });
  assert.equal(digest(broken), brokenHash);
  assert.equal(digest(backup), backupHash);

  unlinkSync(holding);
  unlinkSync(marker);
  const restored = await restoreSqliteDatabase(backup, path.join(dir, "restored.sqlite"));
  assert.equal(restored.outcome, "restored");
});

test("a read-only file still validates, and a denied file is not recreated", async () => {
  const dir = directory();
  const filePath = await validFile(dir);
  const before = digest(filePath);
  if (process.platform === "win32") {
    chmodSync(filePath, 0o444);
  } else {
    chmodSync(filePath, 0o444);
  }
  try {
    assert.equal(validateSqliteDatabase(filePath), null);
    assert.equal(digest(filePath), before);
  } finally {
    chmodSync(filePath, 0o666);
  }

  const denied = path.join(dir, "denied.sqlite");
  writeFileSync(denied, readFileSync(filePath));
  const deniedHash = digest(denied);
  denyRead(denied);
  try {
    assert.equal(validateSqliteDatabase(denied), "permission_denied");
    assert.equal(existsSync(denied), true);
  } finally {
    allowRead(denied);
  }
  assert.equal(digest(denied), deniedHash);
});

test("an injected validator defect stays a coded error and closes the connection", async () => {
  const dir = directory();
  const filePath = await validFile(dir);
  const before = digest(filePath);
  assert.throws(() => validateSqliteDatabase(filePath, { unexpected: true }), {
    message: "sqlite_validation_defect",
  });
  assert.equal(digest(filePath), before);
  assert.equal(validateSqliteDatabase(filePath), null);
  const db = new DatabaseSync(filePath, { readOnly: true });
  const rows = db.prepare("PRAGMA table_info(studies)").all();
  db.close();
  const studyColumns = SQLITE_ACCEPTED_COLUMNS["studies"] ?? [];
  for (const column of studyColumns) {
    const found = rows.find(
      (row) =>
        typeof row === "object" &&
        row !== null &&
        "name" in row &&
        row.name === column.name &&
        "type" in row &&
        typeof row.type === "string" &&
        row.type.toUpperCase() === column.type,
    );
    assert.ok(found);
  }
});

function denyRead(filePath: string): void {
  if (process.platform === "win32") {
    const user = process.env["USERNAME"] ?? "";
    const result = spawnSync("icacls", [filePath, "/deny", `${user}:(R)`], { encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error("acl_unavailable");
    }
    return;
  }
  chmodSync(filePath, 0);
}

function allowRead(filePath: string): void {
  if (process.platform === "win32") {
    const user = process.env["USERNAME"] ?? "";
    spawnSync("icacls", [filePath, "/grant:r", `${user}:(R)`], { encoding: "utf8" });
    return;
  }
  chmodSync(filePath, 0o600);
}
