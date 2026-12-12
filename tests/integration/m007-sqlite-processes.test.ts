import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import type { Permission } from "@trialrelay/domain";
import { permissionsForRole } from "@trialrelay/domain";
import {
  createLocalTestExecutionContext,
  OperationalService,
  type TrustedExecutionContext,
} from "@trialrelay/application";
import {
  demonstrateMigrationRollback,
  openSqliteDatabase,
  sqliteIntegrityCheck,
} from "@trialrelay/infrastructure";
import { DatabaseSync } from "node:sqlite";

const worker = fileURLToPath(new URL("./sqlite-race-worker.ts", import.meta.url));
const tenant = "tnt_m007tenant01";

function actor(
  role: string,
  actorId: string,
  siteId: string | null = null,
): TrustedExecutionContext {
  const permissions = permissionsForRole(role);
  if (permissions === null) {
    throw new Error("missing role");
  }
  return createLocalTestExecutionContext({
    actorId,
    actorType: "human",
    tenantId: tenant,
    siteId,
    permissions,
    correlationId: "cor_m007parent1",
  });
}

function applied<T>(result: { outcome: string; value?: T }): T {
  if (result.outcome !== "applied" || result.value === undefined) {
    throw new Error(result.outcome);
  }
  return result.value;
}

function databaseFile(): string {
  return path.join(mkdtempSync(path.join(tmpdir(), "trialrelay-m007-")), "operational.sqlite");
}

interface WorkerResult {
  readonly outcome: string;
  readonly code: string | null;
  readonly hasValue: boolean;
}

function race(
  file: string,
  operation: string,
  actorId: string,
  permissions: readonly Permission[],
  siteId: string | null,
  body: Record<string, unknown>,
): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--experimental-strip-types",
        worker,
        JSON.stringify({
          file,
          operation,
          actorId,
          tenantId: tenant,
          siteId,
          permissions,
          body,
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
    child.on("exit", (code) => {
      if (operation === "crash-open") {
        resolve({ outcome: "exited", code: String(code), hasValue: false });
        return;
      }
      if (code !== 0) {
        reject(new Error(err || out || "worker failed"));
        return;
      }
      resolve(JSON.parse(out) as WorkerResult);
    });
  });
}

async function seedEvidence(): Promise<{
  file: string;
  evidenceId: string;
  evidenceVersion: number;
  siteId: string;
  siteVersion: number;
  amendmentId: string;
  studyId: string;
}> {
  const file = databaseFile();
  const database = openSqliteDatabase(file);
  const service = new OperationalService(database);
  const study = applied(
    await service.createStudy(actor("study_operator", "actr_operator01"), {
      code: "race-study",
      idempotencyKey: "idem_m007_study01",
    }),
  );
  const site = applied(
    await service.registerSite(actor("site_registrar", "actr_registra01"), {
      studyId: study.id,
      code: "site-one",
      idempotencyKey: "idem_m007_site0001",
    }),
  );
  const protocol = applied(
    await service.registerProtocol(actor("study_operator", "actr_operator01"), {
      studyId: study.id,
      label: "protocol-v1",
      idempotencyKey: "idem_m007_ptcl0001",
    }),
  );
  const amendment = applied(
    await service.registerAmendment(actor("study_operator", "actr_operator01"), {
      protocolId: protocol.id,
      code: "amendment-a",
      idempotencyKey: "idem_m007_amnd0001",
    }),
  );
  applied(
    await service.createObligationPlan(actor("study_operator", "actr_operator01"), {
      amendmentId: amendment.id,
      obligations: [{ code: "training", mandatory: true }],
      idempotencyKey: "idem_m007_plan0001",
    }),
  );
  applied(
    await service.approveObligationPlan(actor("study_operator", "actr_operator01"), {
      amendmentId: amendment.id,
      idempotencyKey: "idem_m007_appr0001",
    }),
  );
  applied(
    await service.generateSiteTasks(actor("study_operator", "actr_operator01"), {
      amendmentId: amendment.id,
      idempotencyKey: "idem_m007_task0001",
    }),
  );
  const contributor = actor("site_contributor", "actr_contrib001", site.id);
  const execution = applied(await service.getSiteExecution(contributor, site.id, amendment.id));
  const submitted = applied(
    await service.submitEvidence(contributor, {
      taskId: execution.tasks[0]?.id ?? "",
      idempotencyKey: "idem_m007_subm0001",
    }),
  );
  database.close();
  return {
    file,
    evidenceId: submitted.id,
    evidenceVersion: submitted.version,
    siteId: site.id,
    siteVersion: site.version,
    amendmentId: amendment.id,
    studyId: study.id,
  };
}

test("two processes cannot both accept the same evidence version", async () => {
  const seeded = await seedEvidence();
  const reviewer = permissionsForRole("evidence_reviewer");
  assert.ok(reviewer);
  const started = performance.now();
  const results = await Promise.all([
    race(seeded.file, "accept", "actr_reviewer01", reviewer, seeded.siteId, {
      evidenceId: seeded.evidenceId,
      expectedVersion: seeded.evidenceVersion,
      idempotencyKey: "idem_m007_acc_0001",
    }),
    race(seeded.file, "accept", "actr_reviewer01", reviewer, seeded.siteId, {
      evidenceId: seeded.evidenceId,
      expectedVersion: seeded.evidenceVersion,
      idempotencyKey: "idem_m007_acc_0002",
    }),
  ]);
  const elapsed = performance.now() - started;
  const applied = results.filter((item) => item.outcome === "applied");
  const conflicts = results.filter((item) => item.outcome === "conflict");
  assert.equal(applied.length, 1);
  assert.equal(conflicts.length, 1);
  const database = openSqliteDatabase(seeded.file);
  const service = new OperationalService(database);
  const evidence = await service.getSiteExecution(
    actor("site_contributor", "actr_contrib001", seeded.siteId),
    seeded.siteId,
    seeded.amendmentId,
  );
  assert.equal(evidence.outcome, "applied");
  assert.equal(evidence.value.evidence[0]?.version, seeded.evidenceVersion + 1);
  database.close();
  assert.ok(elapsed < 10_000);
});

test("two processes cannot both activate the same site version", async () => {
  const seeded = await seedEvidence();
  const reviewerPerms = permissionsForRole("evidence_reviewer");
  const activatorPerms = permissionsForRole("activation_authority");
  assert.ok(reviewerPerms);
  assert.ok(activatorPerms);
  const accepted = await race(
    seeded.file,
    "accept",
    "actr_reviewer01",
    reviewerPerms,
    seeded.siteId,
    {
      evidenceId: seeded.evidenceId,
      expectedVersion: seeded.evidenceVersion,
      idempotencyKey: "idem_m007_ready001",
    },
  );
  assert.equal(accepted.outcome, "applied");
  const results = await Promise.all([
    race(seeded.file, "activate", "actr_activator1", activatorPerms, seeded.siteId, {
      siteId: seeded.siteId,
      amendmentId: seeded.amendmentId,
      expectedSiteVersion: seeded.siteVersion,
      reasonCode: "site-ready",
      idempotencyKey: "idem_m007_act_0001",
    }),
    race(seeded.file, "activate", "actr_activator1", activatorPerms, seeded.siteId, {
      siteId: seeded.siteId,
      amendmentId: seeded.amendmentId,
      expectedSiteVersion: seeded.siteVersion,
      reasonCode: "site-ready",
      idempotencyKey: "idem_m007_act_0002",
    }),
  ]);
  assert.equal(results.filter((item) => item.outcome === "applied").length, 1);
  assert.equal(results.filter((item) => item.outcome === "conflict").length, 1);
  const latest = openSqliteDatabase(seeded.file);
  const service = new OperationalService(latest);
  const execution = await service.getSiteExecution(
    actor("activation_authority", "actr_activator1", seeded.siteId),
    seeded.siteId,
    seeded.amendmentId,
  );
  assert.equal(execution.outcome, "applied");
  assert.equal(execution.value.activation?.decision, "activate");
  assert.equal(execution.value.site.version, seeded.siteVersion + 1);
  latest.close();
});

test("two processes cannot register the same site code", async () => {
  const file = databaseFile();
  const database = openSqliteDatabase(file);
  const service = new OperationalService(database);
  const study = await service.createStudy(actor("study_operator", "actr_operator01"), {
    code: "race-study",
    idempotencyKey: "idem_m007_study02",
  });
  assert.equal(study.outcome, "applied");
  database.close();
  const registrar = permissionsForRole("site_registrar");
  assert.ok(registrar);
  const studyId = study.value.id;
  const results = await Promise.all([
    race(file, "register", "actr_registra01", registrar, null, {
      studyId,
      code: "site-one",
      idempotencyKey: "idem_m007_reg_0001",
    }),
    race(file, "register", "actr_registra01", registrar, null, {
      studyId,
      code: "site-one",
      idempotencyKey: "idem_m007_reg_0002",
    }),
  ]);
  assert.equal(results.filter((item) => item.outcome === "applied").length, 1);
  assert.equal(results.filter((item) => item.outcome === "denied").length, 1);
});

test("an idempotency race returns one apply and one duplicate, then a payload conflict", async () => {
  const file = databaseFile();
  openSqliteDatabase(file).close();
  const operator = permissionsForRole("study_operator");
  assert.ok(operator);
  const results = await Promise.all([
    race(file, "create", "actr_operator01", operator, null, {
      code: "race-study",
      idempotencyKey: "idem_m007_samekey1",
    }),
    race(file, "create", "actr_operator01", operator, null, {
      code: "race-study",
      idempotencyKey: "idem_m007_samekey1",
    }),
  ]);
  assert.equal(results.filter((item) => item.outcome === "applied").length, 1);
  assert.equal(results.filter((item) => item.outcome === "duplicate").length, 1);
  const conflict = await race(file, "create", "actr_operator01", operator, null, {
    code: "other-study",
    idempotencyKey: "idem_m007_samekey1",
  });
  assert.equal(conflict.outcome, "conflict");
  assert.equal(conflict.hasValue, false);
});

test("an uncommitted crash rolls back and a committed write survives restart", async () => {
  const file = databaseFile();
  openSqliteDatabase(file).close();
  const crashed = await race(file, "crash-open", "actr_operator01", [], null, {});
  assert.equal(crashed.code, "1");
  const database = openSqliteDatabase(file);
  const service = new OperationalService(database);
  const empty = await service.listStudies(actor("study_reader", "actr_reader0001"));
  assert.equal(empty.outcome, "applied");
  assert.equal(empty.value.length, 0);
  const created = await service.createStudy(actor("study_operator", "actr_operator01"), {
    code: "kept-study",
    idempotencyKey: "idem_m007_kept0001",
  });
  assert.equal(created.outcome, "applied");
  database.close();
  const reloaded = openSqliteDatabase(file);
  const again = new OperationalService(reloaded);
  const studies = await again.listStudies(actor("study_reader", "actr_reader0001"));
  assert.equal(studies.outcome, "applied");
  assert.equal(studies.value.length, 1);
  assert.equal(sqliteIntegrityCheck(file), "ok");
  reloaded.close();
  writeFileSync(file, "not a database");
  assert.throws(() => openSqliteDatabase(file));
});

test("a second connection observes the busy timeout and a rolled-back migration leaves no table", () => {
  const file = databaseFile();
  openSqliteDatabase(file).close();
  const holder = new DatabaseSync(file);
  holder.exec("BEGIN IMMEDIATE");
  const other = new DatabaseSync(file);
  other.exec("PRAGMA busy_timeout = 100");
  const started = performance.now();
  assert.throws(() => {
    other.exec("BEGIN IMMEDIATE");
  });
  assert.ok(performance.now() - started >= 90);
  holder.exec("ROLLBACK");
  holder.close();
  other.close();
  demonstrateMigrationRollback(file);
  const planted = new DatabaseSync(file);
  planted
    .prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?)")
    .run("2026-01-01T00:00:00Z");
  planted.close();
  assert.throws(() => openSqliteDatabase(file), /sqlite_migration_unsupported/);
});
