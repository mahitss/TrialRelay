import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { permissionsForRole } from "@trialrelay/domain";
import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import {
  backupSqliteDatabase,
  openSqliteDatabase,
  validateSqliteDatabase,
} from "@trialrelay/infrastructure";
import { backup, DatabaseSync } from "node:sqlite";

function directory(): string {
  return mkdtempSync(path.join(tmpdir(), "trialrelay-m010-wal-"));
}

test("a main-file copy misses an uncheckpointed commit and the online backup keeps it", async () => {
  const dir = directory();
  const file = path.join(dir, "live.sqlite");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA wal_autocheckpoint = 0");
  db.exec("CREATE TABLE marker (id INTEGER)");
  db.exec("BEGIN IMMEDIATE");
  db.exec("INSERT INTO marker VALUES (7)");
  db.exec("COMMIT");
  const wal = statSync(`${file}-wal`);
  assert.ok(wal.size > 0);
  const copy = path.join(dir, "main-only.sqlite");
  copyFileSync(file, copy);
  const copied = new DatabaseSync(copy);
  let visible = false;
  try {
    visible = copied.prepare("SELECT id FROM marker").get() !== undefined;
  } catch {
    // The main file has no marker table while the commit is only in the WAL.
  }
  copied.close();
  assert.equal(visible, false);
  const snapshot = path.join(dir, "snapshot.sqlite");
  const pages = await backup(db, snapshot);
  assert.ok(pages > 0);
  const saved = new DatabaseSync(snapshot);
  const row = saved.prepare("SELECT id FROM marker").get() as { id: number };
  assert.equal(row.id, 7);
  saved.close();
  assert.ok(statSync(`${file}-wal`).size > 0);
  db.close();
});

test("checkpoint modes keep a committed row visible", () => {
  const dir = directory();
  const file = path.join(dir, "checkpoint.sqlite");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("CREATE TABLE marker (id INTEGER)");
  db.exec("INSERT INTO marker VALUES (1)");
  const modes = ["PASSIVE", "FULL", "RESTART", "TRUNCATE"] as const;
  const observed: string[] = [];
  for (const mode of modes) {
    const row = db.prepare(`PRAGMA wal_checkpoint(${mode})`).get() as {
      busy: number;
      log: number;
      checkpointed: number;
    };
    observed.push(
      `${mode} busy=${String(row.busy)} log=${String(row.log)} checkpointed=${String(row.checkpointed)}`,
    );
    const marker = db.prepare("SELECT id FROM marker").get() as { id: number };
    assert.equal(marker.id, 1);
  }
  console.log(`m010 checkpoint ${observed.join(" ")}`);
  const reader = new DatabaseSync(file);
  const seen = reader.prepare("SELECT id FROM marker").get() as { id: number };
  assert.equal(seen.id, 1);
  reader.close();
  db.close();
});

test("an operational backup is a standalone file and the immutable validator does not read a WAL sidecar", async () => {
  const dir = directory();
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
      tenantId: "tnt_m010tenant01",
      siteId: null,
      permissions,
      correlationId: "cor_m010wal0001",
    }),
    { code: "m010-aurora", idempotencyKey: "idem_m010wal0001" },
  );
  assert.equal(created.outcome, "applied");
  const snapshot = path.join(dir, "backup.sqlite");
  const saved = await backupSqliteDatabase(file, snapshot);
  assert.equal(saved.outcome, "promoted");
  assert.equal(validateSqliteDatabase(snapshot), null);
  database.close();
  const mainOnly = path.join(dir, "main-only.sqlite");
  writeFileSync(mainOnly, Buffer.alloc(0));
  assert.equal(validateSqliteDatabase(mainOnly), "invalid_backup");
});
