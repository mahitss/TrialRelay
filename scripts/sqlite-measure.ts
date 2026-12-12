import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import { permissionsForRole } from "@trialrelay/domain";
import { openSqliteDatabase, sqliteVersion } from "@trialrelay/infrastructure";

const permissions = permissionsForRole("study_operator");
if (permissions === null) {
  throw new Error("missing role");
}
const file = path.join(
  mkdtempSync(path.join(tmpdir(), "trialrelay-sqlite-measure-")),
  "operational.sqlite",
);
const database = openSqliteDatabase(file);
const service = new OperationalService(database);
const actor = createLocalTestExecutionContext({
  actorId: "actr_operator01",
  actorType: "human",
  tenantId: "tnt_measure00001",
  siteId: null,
  permissions,
  correlationId: "cor_measure001",
});
await service.createStudy(actor, { code: "measure-study", idempotencyKey: "idem_measure_s1" });
const samples = 40;
const startedBytes = process.memoryUsage().heapUsed;
const durations: number[] = [];
let rejected = 0;
const started = performance.now();
await Promise.all(
  Array.from({ length: samples }, async () => {
    const start = performance.now();
    const result = await service.listStudies(actor);
    durations.push(performance.now() - start);
    if (result.outcome !== "applied") {
      rejected += 1;
    }
  }),
);
durations.sort((left, right) => left - right);
process.stdout.write(
  `${JSON.stringify({
    runtime: process.version,
    platform: process.platform,
    sqlite: sqliteVersion(),
    journal: "wal",
    samples,
    succeeded: samples - rejected,
    rejected,
    elapsedMs: Number((performance.now() - started).toFixed(2)),
    p50Ms: Number((durations[Math.floor(samples * 0.5)] ?? 0).toFixed(2)),
    p95Ms: Number((durations[Math.floor(samples * 0.95)] ?? 0).toFixed(2)),
    heapDeltaBytes: process.memoryUsage().heapUsed - startedBytes,
  })}\n`,
);
database.close();
