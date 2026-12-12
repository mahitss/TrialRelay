import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { permissionsForRole } from "@trialrelay/domain";
import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import {
  backupSqliteDatabase,
  openSqliteDatabase,
  restoreSqliteDatabase,
  validateSqliteDatabase,
  type SqliteFileCode,
} from "@trialrelay/infrastructure";
import { DatabaseSync } from "node:sqlite";

const tenant = "tnt_m0102tenant1";

function directory(): string {
  return mkdtempSync(path.join(tmpdir(), "trialrelay-m0102-sem-"));
}

async function validBackup(dir: string): Promise<string> {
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
      correlationId: "cor_m0102sem001",
    }),
    { code: "m0102-aurora", idempotencyKey: "idem_m0102sem001" },
  );
  assert.equal(created.outcome, "applied");
  database.close();
  const chain = new DatabaseSync(file);
  chain.exec("PRAGMA foreign_keys = ON");
  const study = chain.prepare("SELECT id, tenant_id AS tenantId FROM studies").get() as {
    id: string;
    tenantId: string;
  };
  chain
    .prepare(
      `INSERT INTO sites (id, tenant_id, study_id, code, status, version)
       VALUES ('site_m0102site001', ?, ?, 'north', 'registered', 1)`,
    )
    .run(study.tenantId, study.id);
  chain
    .prepare(
      `INSERT INTO protocols (id, tenant_id, study_id, label, version)
       VALUES ('ptcl_m0102ptcl001', ?, ?, 'protocol-v1', 1)`,
    )
    .run(study.tenantId, study.id);
  chain
    .prepare(
      `INSERT INTO amendments (id, tenant_id, study_id, protocol_id, code, version)
       VALUES ('amnd_m0102amnd001', ?, ?, 'ptcl_m0102ptcl001', 'amendment-a', 1)`,
    )
    .run(study.tenantId, study.id);
  chain
    .prepare(
      `INSERT INTO plans (id, tenant_id, amendment_id, status, version, approved_by)
       VALUES ('plan_m0102plan001', ?, 'amnd_m0102amnd001', 'approved', 1, 'actr_operator01')`,
    )
    .run(study.tenantId);
  chain
    .prepare(
      `INSERT INTO tasks (id, tenant_id, study_id, site_id, amendment_id, obligation_code, version)
       VALUES ('task_m0102task001', ?, ?, 'site_m0102site001', 'amnd_m0102amnd001', 'training', 1)`,
    )
    .run(study.tenantId, study.id);
  chain
    .prepare(
      `INSERT INTO evidence (id, tenant_id, site_id, task_id, state, version, submitted_by, reviewed_by, rejection_reason)
       VALUES ('evdn_m0102evdn001', ?, 'site_m0102site001', 'task_m0102task001', 'submitted', 1, 'actr_contrib001', NULL, NULL)`,
    )
    .run(study.tenantId);
  chain.close();
  const backup = path.join(dir, "backup.sqlite");
  assert.equal((await backupSqliteDatabase(file, backup)).outcome, "promoted");
  assert.equal(validateSqliteDatabase(backup), null);
  return backup;
}

function mutate(file: string, sql: string): void {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec(sql);
  db.close();
}

async function expectCode(sql: string, code: SqliteFileCode): Promise<void> {
  const dir = directory();
  const backup = await validBackup(dir);
  const broken = path.join(dir, "broken.sqlite");
  copyFileSync(backup, broken);
  const beforeBroken = readFileSync(broken);
  mutate(broken, sql);
  assert.equal(validateSqliteDatabase(broken), code);
  const destination = path.join(dir, "destination.sqlite");
  copyFileSync(backup, destination);
  const beforeDestination = readFileSync(destination);
  const restored = await restoreSqliteDatabase(broken, destination);
  assert.deepEqual(restored, { outcome: "failed", code });
  assert.equal(readFileSync(destination).equals(beforeDestination), true);
  assert.equal(readFileSync(broken).equals(beforeBroken), false);
}

test("study status outside active is domain_invariant", async () => {
  await expectCode("UPDATE studies SET status = 'closed'", "domain_invariant");
});

test("study version zero is domain_invariant", async () => {
  await expectCode("UPDATE studies SET version = 0", "domain_invariant");
});

test("site status outside the contract is domain_invariant", async () => {
  await expectCode("UPDATE sites SET status = 'nope'", "domain_invariant");
});

test("evidence state outside the contract is domain_invariant", async () => {
  await expectCode("UPDATE evidence SET state = 'bogus'", "domain_invariant");
});

test("activation decision outside the contract is domain_invariant", async () => {
  const dir = directory();
  const backup = await validBackup(dir);
  const broken = path.join(dir, "broken.sqlite");
  copyFileSync(backup, broken);
  mutate(
    broken,
    `INSERT INTO activations (id, tenant_id, study_id, site_id, amendment_id, decision, readiness, actor_id, reason_code, version, created_at)
     SELECT 'actv_m0102actv001', tenant_id, study_id, id, 'amnd_m0102amnd001', 'approve', 'ready', 'actr_operator01', 'site-ready', 1, '2026-12-13T00:00:00Z'
     FROM sites`,
  );
  assert.equal(validateSqliteDatabase(broken), "domain_invariant");
});

test("a site that names another tenant is a foreign-key violation", async () => {
  await expectCode(`UPDATE sites SET tenant_id = 'tnt_m0102other01'`, "foreign_key_violation");
});

test("a stale audit hash is invalid_audit_chain", async () => {
  await expectCode(`UPDATE audits SET outcome = 'denied'`, "invalid_audit_chain");
});

test("a missing audit link is invalid_audit_chain", async () => {
  await expectCode("DELETE FROM audit_links", "invalid_audit_chain");
});

test("task version zero is not rejected by the current snapshot check", async () => {
  const dir = directory();
  const backup = await validBackup(dir);
  const broken = path.join(dir, "broken.sqlite");
  copyFileSync(backup, broken);
  mutate(broken, "UPDATE tasks SET version = 0");
  assert.equal(validateSqliteDatabase(broken), null);
});
