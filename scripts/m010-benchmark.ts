import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { permissionsForRole } from "@trialrelay/domain";
import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import {
  backupSqliteDatabase,
  openSqliteDatabase,
  restoreSqliteDatabase,
  validateSqliteDatabase,
} from "@trialrelay/infrastructure";

const permissions = permissionsForRole("study_operator");
if (permissions === null) {
  throw new Error("missing role");
}
const actor = createLocalTestExecutionContext({
  actorId: "actr_operator01",
  actorType: "human",
  tenantId: "tnt_m010tenant01",
  siteId: null,
  permissions,
  correlationId: "cor_m010bench01",
});

async function measure(count: number): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), "trialrelay-m010-bench-"));
  const file = path.join(dir, "operational.sqlite");
  const database = openSqliteDatabase(file);
  const service = new OperationalService(database);
  const started = performance.now();
  for (let index = 0; index < count; index += 1) {
    const key = `idem_m010b${String(index).padStart(6, "0")}`;
    const created = await service.createStudy(actor, {
      code: `m010-${String(index).padStart(6, "0")}`,
      idempotencyKey: key,
    });
    if (created.outcome !== "applied") {
      throw new Error(created.outcome);
    }
  }
  const createMs = performance.now() - started;
  database.close();
  const backup = path.join(dir, "backup.sqlite");
  const backupStarted = performance.now();
  const saved = await backupSqliteDatabase(file, backup);
  const backupMs = performance.now() - backupStarted;
  if (saved.outcome !== "promoted") {
    throw new Error(saved.code);
  }
  const validateStarted = performance.now();
  const code = validateSqliteDatabase(backup);
  const validateMs = performance.now() - validateStarted;
  const restoreStarted = performance.now();
  const restored = await restoreSqliteDatabase(backup, path.join(dir, "restored.sqlite"));
  const restoreMs = performance.now() - restoreStarted;
  if (restored.outcome !== "restored" || code !== null) {
    throw new Error("benchmark failed");
  }
  const { statSync } = await import("node:fs");
  console.log(
    `studies=${String(count)} create_ms=${createMs.toFixed(1)} backup_ms=${backupMs.toFixed(1)} backup_bytes=${String(statSync(backup).size)} validate_ms=${validateMs.toFixed(1)} restore_ms=${restoreMs.toFixed(1)} heap=${String(process.memoryUsage().heapUsed)}`,
  );
}

await measure(100);
await measure(1000);
await measure(5000);
