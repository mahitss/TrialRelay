import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { permissionsForRole } from "@trialrelay/domain";
import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import {
  backupSqliteDatabase,
  openSqliteDatabase,
  restoreSqliteDatabase,
  type SqliteExitAfter,
} from "@trialrelay/infrastructure";

const worker = fileURLToPath(new URL("./m010-restore-worker.ts", import.meta.url));
const steps: readonly SqliteExitAfter[] = [
  "before-staging",
  "during-staging",
  "after-staging",
  "after-marker",
  "after-holding",
  "after-installed",
  "after-marker-removed",
  "after-cleanup",
];

function directory(): string {
  return mkdtempSync(path.join(tmpdir(), "trialrelay-m010-crash-"));
}

async function seed(dir: string): Promise<{ source: string; backup: string }> {
  const source = path.join(dir, "source.sqlite");
  const permissions = permissionsForRole("study_operator");
  if (permissions === null) {
    throw new Error("missing role");
  }
  const database = openSqliteDatabase(source);
  const created = await new OperationalService(database).createStudy(
    createLocalTestExecutionContext({
      actorId: "actr_operator01",
      actorType: "human",
      tenantId: "tnt_m010tenant01",
      siteId: null,
      permissions,
      correlationId: "cor_m010crash01",
    }),
    { code: "m010-aurora", idempotencyKey: "idem_m010crash01" },
  );
  assert.equal(created.outcome, "applied");
  database.close();
  const backup = path.join(dir, "backup.sqlite");
  assert.equal((await backupSqliteDatabase(source, backup)).outcome, "promoted");
  return { source, backup };
}

function restoreFailure(result: { outcome: string; code?: string }): boolean {
  return (
    result.outcome === "failed" &&
    (result.code === "operation_busy" || result.code === "recovery_required")
  );
}

function crash(backup: string, destination: string, exitAfter: SqliteExitAfter): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", worker, JSON.stringify({ backup, destination, exitAfter })],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let err = "";
    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code !== 1) {
        reject(new Error(`exit ${String(code)} ${err}`));
        return;
      }
      resolve(1);
    });
  });
}

test("process exit at each restore transition leaves the operation detectable", async () => {
  const dir = directory();
  const seeded = await seed(dir);
  for (const step of steps) {
    const destination = path.join(dir, `${step}.sqlite`);
    writeFileSync(destination, readFileSync(seeded.source));
    const before = readFileSync(destination);
    const code = await crash(seeded.backup, destination, step);
    assert.equal(code, 1);
    assert.equal(existsSync(`${destination}.tr-operation`), true);
    assert.throws(() => openSqliteDatabase(destination), /sqlite_recovery_required/);
    const blocked = await restoreSqliteDatabase(seeded.backup, destination);
    assert.equal(restoreFailure(blocked), true);
    const names = readdirSync(dir).filter((name) => name.startsWith(`${step}.sqlite`));
    assert.ok(names.length > 0);
    if (
      step === "before-staging" ||
      step === "during-staging" ||
      step === "after-staging" ||
      step === "after-marker"
    ) {
      assert.equal(readFileSync(destination).equals(before), true);
    }
  }
});
