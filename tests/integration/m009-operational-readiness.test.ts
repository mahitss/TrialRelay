import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { permissionsForRole } from "@trialrelay/domain";
import {
  createLocalTestExecutionContext,
  OperationalService,
  type CreateStudyRequest,
  type TrustedExecutionContext,
} from "@trialrelay/application";
import {
  backupSqliteDatabase,
  inspectSqliteDatabase,
  openSqliteDatabase,
  restoreSqliteDatabase,
} from "@trialrelay/infrastructure";
import { backup, DatabaseSync } from "node:sqlite";

import { DemoSessionStore } from "../../apps/command-center/src/demo-session.ts";
import { DemoContextProvider } from "../../apps/command-center/src/demo-context.ts";
import { DEMO_MODE } from "../../apps/command-center/src/http-boundary.ts";

const worker = fileURLToPath(new URL("./sqlite-race-worker.ts", import.meta.url));
const tenant = "tnt_m009tenant01";

function directory(): string {
  return mkdtempSync(path.join(tmpdir(), "trialrelay-m009-"));
}

function appliedValue<T>(result: { outcome: string; value?: T; code?: string }): T {
  if (result.outcome !== "applied" || result.value === undefined) {
    throw new Error(result.outcome);
  }
  return result.value;
}

function actor(): TrustedExecutionContext {
  const permissions = permissionsForRole("study_operator");
  if (permissions === null) {
    throw new Error("missing role");
  }
  return createLocalTestExecutionContext({
    actorId: "actr_operator01",
    actorType: "human",
    tenantId: tenant,
    siteId: null,
    permissions,
    correlationId: "cor_m009backup1",
  });
}

test("an online backup restores study, idempotency, audit, and schema", async () => {
  const dir = directory();
  const file = path.join(dir, "operational.sqlite");
  const database = openSqliteDatabase(file);
  const service = new OperationalService(database);
  const created = await service.createStudy(actor(), {
    code: "m009-aurora",
    idempotencyKey: "idem_m009bak0001",
  });
  assert.equal(created.outcome, "applied");
  database.close();

  const backupPath = path.join(dir, "backup.sqlite");
  const saved = await backupSqliteDatabase(file, backupPath);
  assert.equal(saved.outcome, "promoted");

  const again = openSqliteDatabase(file);
  const second = await new OperationalService(again).createStudy(actor(), {
    code: "m009-beacon",
    idempotencyKey: "idem_m009bak0002",
  });
  assert.equal(second.outcome, "applied");
  again.close();

  const restored = path.join(dir, "restored.sqlite");
  const restoredResult = await restoreSqliteDatabase(backupPath, restored);
  assert.equal(restoredResult.outcome, "restored");
  const snapshot = inspectSqliteDatabase(restored);
  assert.equal(snapshot.integrity, "ok");
  assert.equal(snapshot.schemaVersion, 2);
  assert.equal(snapshot.studies, 1);
  assert.equal(snapshot.idempotency, 1);
  assert.equal(snapshot.audits, 1);
  assert.equal(snapshot.auditChainOk, true);
  assert.equal(snapshot.foreignKeyViolations, 0);
  assert.equal(inspectSqliteDatabase(file).studies, 2);
});

test("a raw main-file copy misses a commit that is still in the WAL", () => {
  const dir = directory();
  const file = path.join(dir, "live.sqlite");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("CREATE TABLE marker (id INTEGER)");
  db.exec("BEGIN IMMEDIATE");
  db.exec("INSERT INTO marker VALUES (1)");
  db.exec("COMMIT");
  const copy = path.join(dir, "raw-copy.sqlite");
  copyFileSync(file, copy);
  const copied = new DatabaseSync(copy);
  assert.throws(() => copied.prepare("SELECT id FROM marker").get());
  copied.close();
  const saved = path.join(dir, "online.sqlite");
  return backup(db, saved).then((pages) => {
    assert.ok(pages > 0);
    const check = new DatabaseSync(saved);
    const row = check.prepare("SELECT id FROM marker").get() as { id: number };
    assert.equal(row.id, 1);
    check.close();
    db.close();
  });
});

test("a corrupt or interrupted backup is refused", async () => {
  const dir = directory();
  const file = path.join(dir, "operational.sqlite");
  const database = openSqliteDatabase(file);
  database.close();
  const broken = path.join(dir, "broken.sqlite");
  writeFileSync(broken, "not a database");
  const refused = await restoreSqliteDatabase(broken, path.join(dir, "out.sqlite"));
  assert.deepEqual(refused, { outcome: "failed", code: "invalid_backup" });

  const source = new DatabaseSync(file);
  const partial = path.join(dir, "partial.sqlite");
  await assert.rejects(
    backup(source, partial, {
      rate: 1,
      progress() {
        throw new Error("backup_interrupted");
      },
    }),
    { message: "backup_interrupted" },
  );
  source.close();
  writeFileSync(partial, Buffer.from("partial"));
  const partialRestore = await restoreSqliteDatabase(partial, path.join(dir, "partial-out.sqlite"));
  assert.deepEqual(partialRestore, { outcome: "failed", code: "invalid_backup" });
});

test("closing during an open transaction leaves the study uncommitted", async () => {
  const file = path.join(directory(), "operational.sqlite");
  const database = openSqliteDatabase(file);
  let release = (): void => undefined;
  const started = new Promise<void>((resolve) => {
    const pending = database.transact(async (tx) => {
      tx.insertStudy({
        id: "stdy_m009hold0001",
        tenantId: tenant,
        code: "m009-hold",
        status: "active",
        version: 1,
        createdBy: "actr_operator01",
      });
      resolve();
      await new Promise<void>((done) => {
        release = done;
      });
    });
    pending.catch(() => undefined);
  });
  await started;
  database.close();
  release();
  const reopened = openSqliteDatabase(file);
  const listed = await new OperationalService(reopened).listStudies(actor());
  assert.equal(appliedValue(listed).length, 0);
  reopened.close();
});

test("a killed writer leaves no study and the file opens again", async () => {
  const file = path.join(directory(), "operational.sqlite");
  const database = openSqliteDatabase(file);
  database.close();
  const code = await new Promise<number>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--experimental-strip-types",
        worker,
        JSON.stringify({
          file,
          operation: "crash-open",
          actorId: "actr_operator01",
          tenantId: tenant,
          siteId: null,
          permissions: [],
          body: {},
        }),
      ],
      { stdio: "ignore" },
    );
    child.on("error", reject);
    child.on("exit", (status) => {
      resolve(status ?? -1);
    });
  });
  assert.equal(code, 1);
  const snapshot = inspectSqliteDatabase(file);
  assert.equal(snapshot.studies, 0);
  assert.equal(snapshot.integrity, "ok");
  assert.equal(snapshot.schemaVersion, 2);
});

test("logout invalidates a demo session and a forged actor is not applied", async () => {
  const clock = { value: Date.parse("2026-12-12T00:00:00Z") };
  const store = new DemoSessionStore({
    now() {
      return clock.value;
    },
  });
  const session = store.create("operator");
  assert.notEqual(store.read(session.id), "invalid");
  store.invalidate(session.id);
  assert.equal(store.read(session.id), "invalid");

  const provider = new DemoContextProvider(DEMO_MODE);
  const operator = provider.resolve("operator", { north: null, south: null });
  assert.equal(operator?.permissions.includes("site:activate"), false);

  const file = path.join(directory(), "operational.sqlite");
  const database = openSqliteDatabase(file);
  const service = new OperationalService(database);
  const ctx = actor();
  const forged = {
    code: "m009-aurora",
    idempotencyKey: "idem_m009forged1",
    actorId: "actr_spoof0001",
    tenantId: "tnt_othertenant1",
  } as CreateStudyRequest;
  const denied = await service.createStudy(ctx, forged);
  assert.equal(denied.outcome, "denied");
  assert.equal(denied.code, "invalid_input");
  assert.equal(appliedValue(await service.listStudies(ctx)).length, 0);
  database.close();
});
