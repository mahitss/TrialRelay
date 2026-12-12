import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { emptyAuditIntegrity } from "@trialrelay/application";
import { openSqliteDatabase, type MigrationExit } from "@trialrelay/infrastructure";
import { SQLITE_MIGRATION_V1 } from "../../packages/infrastructure/src/sqlite-schema.ts";
import { DatabaseSync } from "node:sqlite";

const worker = fileURLToPath(new URL("./m010-1-migration-worker.ts", import.meta.url));

function directory(): string {
  return mkdtempSync(path.join(tmpdir(), "trialrelay-m0101-mig-"));
}

function versionOne(file: string): void {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`);
  db.exec("BEGIN IMMEDIATE");
  db.exec(SQLITE_MIGRATION_V1);
  const integrity = emptyAuditIntegrity();
  db.prepare("INSERT INTO audit_meta (id, algorithm, genesis) VALUES (1, ?, ?)").run(
    integrity.algorithm,
    integrity.genesis,
  );
  db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)").run(
    "2026-12-13T00:00:00Z",
  );
  db.exec("COMMIT");
  db.close();
}

function run(file: string, exitMigrationAt: MigrationExit): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", worker, JSON.stringify({ file, exitMigrationAt })],
      { stdio: "ignore" },
    );
    child.on("error", reject);
    child.on("exit", (code) => {
      resolve(code ?? -1);
    });
  });
}

test("a migration exit before commit stays version 1 and after commit is version 2", async () => {
  const before = path.join(directory(), "before.sqlite");
  versionOne(before);
  assert.equal(await run(before, "before-commit"), 1);
  const reopened = new DatabaseSync(before);
  const version = reopened
    .prepare("SELECT MAX(version) AS version FROM schema_migrations")
    .get() as {
    version: number;
  };
  reopened.close();
  assert.equal(version.version, 1);
  const resumed = openSqliteDatabase(before);
  resumed.close();
  const afterResume = new DatabaseSync(before);
  const migrated = afterResume
    .prepare("SELECT MAX(version) AS version FROM schema_migrations")
    .get() as {
    version: number;
  };
  afterResume.close();
  assert.equal(migrated.version, 2);

  const after = path.join(directory(), "after.sqlite");
  versionOne(after);
  assert.equal(await run(after, "after-commit"), 1);
  const committed = new DatabaseSync(after);
  const done = committed.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as {
    version: number;
  };
  const integrity = committed.prepare("PRAGMA integrity_check").get() as {
    integrity_check: string;
  };
  committed.close();
  assert.equal(done.version, 2);
  assert.equal(integrity.integrity_check, "ok");
});
