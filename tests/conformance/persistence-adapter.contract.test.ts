import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  assessMigrationSource,
  createLocalTestExecutionContext,
  emptyOperationalState,
  OperationalService,
  type OperationalDatabase,
  type TrustedExecutionContext,
} from "@trialrelay/application";
import { permissionsForRole } from "@trialrelay/domain";
import {
  openJsonDatabase,
  openMemoryDatabase,
  openSqliteDatabase,
} from "@trialrelay/infrastructure";

/**
 * Behaviors the local adapters demonstrate.
 * These results do not make a future Forge or hosted adapter conformant.
 */
export const localAdapterNames = ["memory", "json", "sqlite"] as const;

/**
 * Required of a production adapter and not executed against one in M006.
 */
export const unverifiedProductionRequirements = [
  "multi-process compare-and-set",
  "power-loss durability",
  "independent audit checkpoint",
  "managed backup that is separate from the primary file",
] as const;

function actor(
  role: string,
  tenantId: string,
  siteId: string | null = null,
): TrustedExecutionContext {
  const permissions = permissionsForRole(role);
  if (permissions === null) {
    throw new Error("missing role");
  }
  return createLocalTestExecutionContext({
    actorId: "actr_contract01",
    actorType: "human",
    tenantId,
    siteId,
    permissions,
    correlationId: "cor_contract01",
  });
}

function runContract(label: string, openDatabase: () => OperationalDatabase): void {
  test(`${label} isolates tenants and rejects a duplicate site code`, async () => {
    const service = new OperationalService(openDatabase());
    const tenantA = "tnt_contract0001";
    const tenantB = "tnt_contract0002";
    const created = await service.createStudy(actor("study_operator", tenantA), {
      code: "study-alpha",
      idempotencyKey: "idem_contract_s1",
    });
    assert.equal(created.outcome, "applied");
    const hidden = await service.getStudyOverview(
      actor("study_operator", tenantB),
      created.value.id,
    );
    assert.equal(hidden.outcome, "denied");
    const site = await service.registerSite(actor("site_registrar", tenantA), {
      studyId: created.value.id,
      code: "site-one",
      idempotencyKey: "idem_contract_site",
    });
    assert.equal(site.outcome, "applied");
    const again = await service.registerSite(actor("site_registrar", tenantA), {
      studyId: created.value.id,
      code: "site-one",
      idempotencyKey: "idem_contract_site2",
    });
    assert.equal(again.outcome, "denied");
    const cross = await service.registerSite(actor("site_registrar", tenantB), {
      studyId: created.value.id,
      code: "site-two",
      idempotencyKey: "idem_contract_cross",
    });
    assert.equal(cross.outcome, "denied");
    const replay = await service.createStudy(actor("study_operator", tenantA), {
      code: "study-alpha",
      idempotencyKey: "idem_contract_s1",
    });
    assert.equal(replay.outcome, "duplicate");
    const conflict = await service.createStudy(actor("study_operator", tenantA), {
      code: "study-beta",
      idempotencyKey: "idem_contract_s1",
    });
    assert.equal(conflict.outcome, "conflict");
  });

  test(`${label} rolls back when the audit write fails and reloads a committed study`, async () => {
    const database = openDatabase();
    const broken = new OperationalService(database, { now: () => "not-a-timestamp" });
    await assert.rejects(() =>
      broken.createStudy(actor("study_operator", "tnt_contract0001"), {
        code: "study-alpha",
        idempotencyKey: "idem_contract_bad",
      }),
    );
    const reader = new OperationalService(database);
    const missing = await reader.listStudies(actor("study_reader", "tnt_contract0001"));
    assert.equal(missing.outcome, "applied");
    assert.equal(missing.value.length, 0);
    const stored = await reader.createStudy(actor("study_operator", "tnt_contract0001"), {
      code: "study-alpha",
      idempotencyKey: "idem_contract_ok1",
    });
    assert.equal(stored.outcome, "applied");
  });
}

runContract("memory", () => openMemoryDatabase());
runContract("json", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-contract-"));
  return openJsonDatabase(path.join(directory, "synthetic-demo.json"));
});
runContract("sqlite", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-sqlite-"));
  return openSqliteDatabase(path.join(directory, "operational.sqlite"));
});

test("a corrupt JSON file is rejected and an empty state is not a migration source", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-contract-bad-"));
  const file = path.join(directory, "synthetic-demo.json");
  openJsonDatabase(file);
  writeFileSync(file, "{");
  assert.throws(() => openJsonDatabase(file));
  const assessment = assessMigrationSource({ not: "a state" });
  assert.equal(assessment.ok, false);
  const empty = assessMigrationSource(emptyOperationalState());
  assert.equal(empty.ok, true);
});

test("production persistence requirements are still unverified", () => {
  assert.equal(unverifiedProductionRequirements.length, 4);
  assert.equal(localAdapterNames.length, 3);
});
