import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { permissionsForRole } from "@trialrelay/domain";
import { inspectSqliteDatabase, openSqliteDatabase } from "@trialrelay/infrastructure";

const worker = fileURLToPath(new URL("./sqlite-race-worker.ts", import.meta.url));
const tenant = "tnt_m010tenant01";

function directory(): string {
  return mkdtempSync(path.join(tmpdir(), "trialrelay-m010-race-"));
}

function createStudy(file: string, key: string): Promise<{ outcome: string; code: string | null }> {
  const permissions = permissionsForRole("study_operator");
  if (permissions === null) {
    throw new Error("missing role");
  }
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--experimental-strip-types",
        worker,
        JSON.stringify({
          file,
          operation: "create",
          actorId: "actr_operator01",
          tenantId: tenant,
          siteId: null,
          permissions,
          body: { code: "m010-shared", idempotencyKey: key },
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
    child.on("exit", (code) => {
      if (code !== 0) {
        reject(new Error(err || out || "worker failed"));
        return;
      }
      resolve(JSON.parse(out) as { outcome: string; code: string | null });
    });
  });
}

test("four processes cannot create the same study code twice", async () => {
  const file = path.join(directory(), "operational.sqlite");
  const database = openSqliteDatabase(file);
  database.close();
  const results = await Promise.all([
    createStudy(file, "idem_m010race001"),
    createStudy(file, "idem_m010race002"),
    createStudy(file, "idem_m010race003"),
    createStudy(file, "idem_m010race004"),
  ]);
  const applied = results.filter((item) => item.outcome === "applied");
  const denied = results.filter((item) => item.outcome === "denied");
  assert.equal(applied.length, 1);
  assert.equal(denied.length, 3);
  const snapshot = inspectSqliteDatabase(file);
  assert.equal(snapshot.studies, 1);
  assert.equal(snapshot.idempotency, 1);
  assert.equal(snapshot.audits, 4);
  assert.equal(snapshot.foreignKeyViolations, 0);
  assert.equal(snapshot.integrity, "ok");
  assert.equal(snapshot.auditChainOk, true);
});
