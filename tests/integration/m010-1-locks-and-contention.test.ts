import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { permissionsForRole } from "@trialrelay/domain";
import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import {
  backupSqliteDatabase,
  inspectSqliteDatabase,
  openSqliteDatabase,
  validateSqliteDatabase,
} from "@trialrelay/infrastructure";
import { DatabaseSync } from "node:sqlite";

const backupWorker = fileURLToPath(new URL("./m010-1-backup-worker.ts", import.meta.url));
const raceWorker = fileURLToPath(new URL("./sqlite-race-worker.ts", import.meta.url));
const tenant = "tnt_m0101tenant1";

function directory(): string {
  return mkdtempSync(path.join(tmpdir(), "trialrelay-m0101-"));
}

async function seed(dir: string): Promise<string> {
  const file = path.join(dir, "source.sqlite");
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
      correlationId: "cor_m0101lock01",
    }),
    { code: "m0101-aurora", idempotencyKey: "idem_m0101lock01" },
  );
  assert.equal(created.outcome, "applied");
  database.close();
  return file;
}

test("a replaced lock is not deleted on release", async () => {
  const dir = directory();
  const source = await seed(dir);
  const destination = path.join(dir, "backup.sqlite");
  const lock = `${destination}.tr-operation`;
  const foreign = "trialrelay-operation-lock-v1\n" + "ab".repeat(32) + "\n999\nbackup\n";
  const result = await backupSqliteDatabase(source, destination, {
    beforeRelease(lockPath) {
      writeFileSync(lockPath, foreign);
    },
  });
  assert.deepEqual(result, { outcome: "failed", code: "lock_not_owned" });
  assert.equal(readFileSync(lock, "utf8"), foreign);
  assert.throws(() => openSqliteDatabase(destination), /sqlite_recovery_required/);
});

test("a deleted lock is not recreated", async () => {
  const dir = directory();
  const source = await seed(dir);
  const destination = path.join(dir, "backup.sqlite");
  const lock = `${destination}.tr-operation`;
  const result = await backupSqliteDatabase(source, destination, {
    beforeRelease(lockPath) {
      unlinkSync(lockPath);
    },
  });
  assert.deepEqual(result, { outcome: "failed", code: "lock_not_owned" });
  assert.equal(existsSync(lock), false);
});

test("two backup processes cannot both own one destination", async () => {
  const dir = directory();
  const source = await seed(dir);
  const destination = path.join(dir, "backup.sqlite");
  const first = startBackup(source, destination, path.join(dir, "ready-a"));
  const second = startBackup(source, destination, path.join(dir, "ready-b"));
  await waitForFiles([path.join(dir, "ready-a"), path.join(dir, "ready-b")]);
  first.go();
  second.go();
  const resultTimer = timeout(first.child, second.child, dir);
  const results = await Promise.race([
    Promise.all([first.result, second.result]),
    resultTimer.promise,
  ]);
  resultTimer.cancel();
  const promoted = results.filter((item) => item.outcome === "promoted");
  const busy = results.filter(
    (item) => item.outcome === "failed" && item.code === "operation_busy",
  );
  assert.equal(promoted.length, 1);
  assert.equal(busy.length, 1);
  assert.equal(validateSqliteDatabase(destination), null);
  const snapshot = inspectSqliteDatabase(destination);
  assert.equal(snapshot.studies, 1);
});

test("eight processes create one study and eight share one idempotency key", async () => {
  const dir = directory();
  const file = path.join(dir, "operational.sqlite");
  const database = openSqliteDatabase(file);
  database.close();
  const distinct = await Promise.all(
    Array.from({ length: 8 }, (_item, index) =>
      createStudy(file, "m0101-shared", `idem_m0101d${String(index).padStart(2, "0")}`),
    ),
  );
  assert.equal(distinct.filter((item) => item.outcome === "applied").length, 1);
  assert.equal(distinct.filter((item) => item.outcome === "denied").length, 7);
  const sameFile = path.join(dir, "same.sqlite");
  openSqliteDatabase(sameFile).close();
  const same = await Promise.all(
    Array.from({ length: 8 }, () => createStudy(sameFile, "m0101-same", "idem_m0101same01")),
  );
  assert.equal(same.filter((item) => item.outcome === "applied").length, 1);
  assert.equal(same.filter((item) => item.outcome === "duplicate").length, 7);
  const clashFile = path.join(dir, "clash.sqlite");
  openSqliteDatabase(clashFile).close();
  const conflict = await Promise.all(
    Array.from({ length: 8 }, (_item, index) =>
      createStudy(clashFile, `m0101-c${String(index)}`, "idem_m0101clash1"),
    ),
  );
  assert.equal(conflict.filter((item) => item.outcome === "applied").length, 1);
  assert.equal(conflict.filter((item) => item.outcome === "conflict").length, 7);
  const snapshot = inspectSqliteDatabase(file);
  assert.equal(snapshot.foreignKeyViolations, 0);
  assert.equal(snapshot.auditChainOk, true);
  assert.equal(snapshot.integrity, "ok");
});

test("an open write is absent from a concurrent backup and present after commit", async () => {
  const dir = directory();
  const source = await seed(dir);
  const holder = new DatabaseSync(source);
  holder.exec("PRAGMA busy_timeout = 5000");
  holder.exec("BEGIN IMMEDIATE");
  holder.exec(
    `INSERT INTO studies (id, tenant_id, code, status, version, created_by)
     VALUES ('stdy_m0101hold001', '${tenant}', 'm0101-held', 'active', 1, 'actr_operator01')`,
  );
  const during = path.join(dir, "during.sqlite");
  const whileOpen = await backupSqliteDatabase(source, during);
  holder.exec("ROLLBACK");
  holder.close();
  if (whileOpen.outcome === "promoted") {
    const seen = new DatabaseSync(during);
    const row = seen.prepare("SELECT id FROM studies WHERE code = 'm0101-held'").get();
    seen.close();
    assert.equal(row, undefined);
  } else {
    assert.equal(whileOpen.outcome, "failed");
  }
  const after = path.join(dir, "after.sqlite");
  assert.equal((await backupSqliteDatabase(source, after)).outcome, "promoted");
  const saved = new DatabaseSync(after);
  const committed = saved.prepare("SELECT code FROM studies").all() as { code: string }[];
  saved.close();
  assert.deepEqual(
    committed.map((item) => item.code),
    ["m0101-aurora"],
  );
});

function timeout(
  left: ChildProcess,
  right: ChildProcess,
  dir = "",
): { promise: Promise<never>; cancel: () => void } {
  let timer: NodeJS.Timeout;
  const promise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      left.kill();
      right.kill();
      const names = dir.length > 0 ? readFileNames(dir) : "";
      reject(new Error(`backup barrier timed out ${names}`));
    }, 8000);
  });
  return {
    promise,
    cancel() {
      clearTimeout(timer);
    },
  };
}

function readFileNames(dir: string): string {
  return readdirSync(dir).join(",");
}

function waitForFiles(files: readonly string[]): Promise<void> {
  if (files.every((file) => existsSync(file))) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const watcher = watch(path.dirname(files[0] ?? "."), () => {
      if (files.every((file) => existsSync(file))) {
        clearTimeout(timer);
        watcher.close();
        resolve();
      }
    });
    const timer = setTimeout(() => {
      watcher.close();
      reject(new Error("ready files were not created"));
    }, 8000);
  });
}

function startBackup(
  source: string,
  destination: string,
  readyFile: string,
): {
  child: ChildProcess;
  go: () => void;
  result: Promise<{ outcome: string; code?: string }>;
} {
  const child = spawn(
    process.execPath,
    [
      "--experimental-strip-types",
      backupWorker,
      JSON.stringify({ source, destination, readyFile }),
    ],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  let out = "";
  child.stdout.on("data", (chunk: Buffer) => {
    out += chunk.toString("utf8");
  });
  return {
    child,
    go() {
      child.stdin.write("go\n");
    },
    result: childResult(child, () => out),
  };
}

function childResult(
  child: ChildProcess,
  output: () => string,
): Promise<{ outcome: string; code?: string }> {
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code !== 0) {
        reject(new Error(output()));
        return;
      }
      const line = output()
        .split("\n")
        .filter((item) => item.startsWith("{"))
        .at(-1);
      if (line === undefined) {
        reject(new Error(output()));
        return;
      }
      resolve(JSON.parse(line) as { outcome: string; code?: string });
    });
  });
}

function createStudy(
  file: string,
  code: string,
  key: string,
): Promise<{ outcome: string; code: string | null }> {
  const permissions = permissionsForRole("study_operator");
  if (permissions === null) {
    throw new Error("missing role");
  }
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--experimental-strip-types",
        raceWorker,
        JSON.stringify({
          file,
          operation: "create",
          actorId: "actr_operator01",
          tenantId: tenant,
          siteId: null,
          permissions,
          body: { code, idempotencyKey: key },
        }),
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("exit", (status) => {
      if (status !== 0) {
        reject(new Error(err || out));
        return;
      }
      resolve(JSON.parse(out) as { outcome: string; code: string | null });
    });
  });
}
