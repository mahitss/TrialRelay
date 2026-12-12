import assert from "node:assert/strict";
import { mkdtempSync, renameSync, symlinkSync } from "node:fs";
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
import { DatabaseSync } from "node:sqlite";

const tenant = "tnt_m010tenant01";

function directory(): string {
  return mkdtempSync(path.join(tmpdir(), "trialrelay-m010-domain-"));
}

async function seed(dir: string): Promise<string> {
  const file = path.join(dir, "operational.sqlite");
  const permissions = permissionsForRole("study_operator");
  if (permissions === null) {
    throw new Error("missing role");
  }
  const database = openSqliteDatabase(file);
  const created = await new OperationalService(database).createStudy(
    createLocalTestExecutionContext({
      actorId: "actr_operator01",
      actorType: "human",
      tenantId: tenant,
      siteId: null,
      permissions,
      correlationId: "cor_m010domain1",
    }),
    { code: "m010-aurora", idempotencyKey: "idem_m010domain1" },
  );
  assert.equal(created.outcome, "applied");
  database.close();
  return file;
}

test("a version-2 file with a missing version column is malformed, not a defect", async () => {
  const dir = directory();
  const file = await seed(dir);
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec("CREATE TABLE schema_migrations_bad (applied_at TEXT NOT NULL)");
  db.exec(
    "INSERT INTO schema_migrations_bad (applied_at) SELECT applied_at FROM schema_migrations",
  );
  db.exec("DROP TABLE schema_migrations");
  db.exec("ALTER TABLE schema_migrations_bad RENAME TO schema_migrations");
  db.close();
  assert.equal(validateSqliteDatabase(file), "malformed_schema");
});

test("an illegal evidence state fails the snapshot and is not restored", async () => {
  const dir = directory();
  const file = await seed(dir);
  const backup = path.join(dir, "backup.sqlite");
  assert.equal((await backupSqliteDatabase(file, backup)).outcome, "promoted");
  const db = new DatabaseSync(backup);
  db.prepare("UPDATE studies SET status = 'closed'").run();
  db.close();
  assert.equal(validateSqliteDatabase(backup), "domain_invariant");
  const destination = path.join(dir, "destination.sqlite");
  const restored = await restoreSqliteDatabase(backup, destination);
  assert.deepEqual(restored, { outcome: "failed", code: "domain_invariant" });
});

test("a symlink is not opened as a database", async () => {
  const dir = directory();
  const file = await seed(dir);
  const link = path.join(dir, "link.sqlite");
  try {
    symlinkSync(file, link);
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    assert.ok(code === "EPERM" || code === "EACCES");
    console.log(`m010 symlink creation ${code}`);
    return;
  }
  assert.equal(validateSqliteDatabase(link), "invalid_backup");
});

test("replacing the path after classification is the file SQLite opens", async () => {
  const dir = directory();
  const file = await seed(dir);
  const other = path.join(dir, "other.sqlite");
  writeEmpty(other);
  const result = validateSqliteDatabase(file, {
    beforeOpen() {
      renameSync(file, `${file}.aside`);
      renameSync(other, file);
    },
  });
  assert.equal(result, "invalid_backup");
});

function writeEmpty(file: string): void {
  const db = new DatabaseSync(file);
  db.close();
}
