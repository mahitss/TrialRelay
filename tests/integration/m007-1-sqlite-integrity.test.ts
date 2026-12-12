import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { permissionsForRole } from "@trialrelay/domain";
import {
  createLocalTestExecutionContext,
  OperationalService,
  type TrustedExecutionContext,
} from "@trialrelay/application";
import { openSqliteDatabase, type SqliteOperationalDatabase } from "@trialrelay/infrastructure";
import { DatabaseSync } from "node:sqlite";

const tenantA = "tnt_m0071tenanta";
const tenantB = "tnt_m0071tenantb";

function file(): string {
  return path.join(mkdtempSync(path.join(tmpdir(), "trialrelay-m0071-")), "operational.sqlite");
}

function actor(role: string, actorId: string, tenantId: string): TrustedExecutionContext {
  const permissions = permissionsForRole(role);
  if (permissions === null) {
    throw new Error("missing role");
  }
  return createLocalTestExecutionContext({
    actorId,
    actorType: "human",
    tenantId,
    siteId: null,
    permissions,
    correlationId: "cor_m0071test01",
  });
}

function countStudies(db: SqliteOperationalDatabase, tenantId: string): Promise<number> {
  const service = new OperationalService(db);
  return service.listStudies(actor("study_reader", "actr_reader0001", tenantId)).then((result) => {
    assert.equal(result.outcome, "applied");
    return result.value.length;
  });
}

test("work and commit failures roll back unless commit was acknowledged", async () => {
  const pathName = file();
  const database = openSqliteDatabase(pathName);
  const service = new OperationalService(database);
  const operator = actor("study_operator", "actr_operator01", tenantA);
  database.setFaults({ failBeforeCommit: true });
  await assert.rejects(
    () => service.createStudy(operator, { code: "study-a", idempotencyKey: "idem_m0071_pre001" }),
    /sqlite_commit_aborted/,
  );
  assert.equal(await countStudies(database, tenantA), 0);
  assert.equal(database.connectionState(), "open");

  database.setFaults({ failCommit: "before" });
  await assert.rejects(
    () => service.createStudy(operator, { code: "study-a", idempotencyKey: "idem_m0071_pre002" }),
    /sqlite_commit_failed/,
  );
  assert.equal(await countStudies(database, tenantA), 0);

  database.setFaults({ failNextAuditAppend: true });
  await assert.rejects(
    () => service.createStudy(operator, { code: "study-a", idempotencyKey: "idem_m0071_aud001" }),
    /audit_append_failed/,
  );
  assert.equal(await countStudies(database, tenantA), 0);

  database.setFaults({ failAfterAuditRow: true });
  await assert.rejects(
    () => service.createStudy(operator, { code: "study-a", idempotencyKey: "idem_m0071_lnk001" }),
    /audit_link_failed/,
  );
  assert.equal(await countStudies(database, tenantA), 0);

  database.setFaults({ failCommit: "after" });
  await assert.rejects(
    () => service.createStudy(operator, { code: "study-a", idempotencyKey: "idem_m0071_ack001" }),
    /sqlite_commit_acknowledged/,
  );
  assert.equal(await countStudies(database, tenantA), 1);
  const replay = await service.createStudy(operator, {
    code: "study-a",
    idempotencyKey: "idem_m0071_ack001",
  });
  assert.equal(replay.outcome, "duplicate");
  assert.equal(await countStudies(database, tenantA), 1);
  const conflict = await service.createStudy(operator, {
    code: "study-b",
    idempotencyKey: "idem_m0071_ack001",
  });
  assert.equal(conflict.outcome, "conflict");
  assert.equal("value" in conflict, false);
  database.close();
});

test("a failed rollback makes the connection unusable", async () => {
  const database = openSqliteDatabase(file());
  const service = new OperationalService(database);
  database.setFaults({ failBeforeCommit: true, failRollback: true });
  await assert.rejects(
    () =>
      service.createStudy(actor("study_operator", "actr_operator01", tenantA), {
        code: "study-a",
        idempotencyKey: "idem_m0071_rb0001",
      }),
    /sqlite_rollback_failed/,
  );
  assert.equal(database.connectionState(), "unusable");
  await assert.rejects(
    () =>
      service.createStudy(actor("study_operator", "actr_operator01", tenantA), {
        code: "study-b",
        idempotencyKey: "idem_m0071_rb0002",
      }),
    /sqlite_connection_unusable/,
  );
  database.close();
  database.close();
  await assert.rejects(() => database.transact(() => undefined), /sqlite_connection_unusable/);
});

test("direct SQL rejects cross-tenant and cross-study relationships", () => {
  const pathName = file();
  const database = openSqliteDatabase(pathName);
  database.close();
  const db = new DatabaseSync(pathName);
  db.exec("PRAGMA foreign_keys = ON");
  db.prepare(
    `INSERT INTO studies (id, tenant_id, code, status, version, created_by)
     VALUES ('stdy_00000000000a', ?, 'study-a', 'active', 1, 'actr_operator01')`,
  ).run(tenantA);
  db.prepare(
    `INSERT INTO studies (id, tenant_id, code, status, version, created_by)
     VALUES ('stdy_00000000000b', ?, 'study-b', 'active', 1, 'actr_operator01')`,
  ).run(tenantB);
  db.prepare(
    `INSERT INTO protocols (id, tenant_id, study_id, label, version)
     VALUES ('ptcl_00000000000a', ?, 'stdy_00000000000a', 'protocol-a', 1)`,
  ).run(tenantA);
  db.prepare(
    `INSERT INTO amendments (id, tenant_id, study_id, protocol_id, code, version)
     VALUES ('amnd_00000000000a', ?, 'stdy_00000000000a', 'ptcl_00000000000a', 'amend-a', 1)`,
  ).run(tenantA);
  db.prepare(
    `INSERT INTO sites (id, tenant_id, study_id, code, status, version)
     VALUES ('site_00000000000a', ?, 'stdy_00000000000a', 'site-a', 'registered', 1)`,
  ).run(tenantA);
  assert.throws(() => {
    db.prepare(
      `INSERT INTO sites (id, tenant_id, study_id, code, status, version)
       VALUES ('site_00000000000b', ?, 'stdy_00000000000a', 'site-b', 'registered', 1)`,
    ).run(tenantB);
  });
  assert.throws(() => {
    db.prepare(
      `INSERT INTO protocols (id, tenant_id, study_id, label, version)
       VALUES ('ptcl_00000000000b', ?, 'stdy_00000000000a', 'protocol-b', 1)`,
    ).run(tenantB);
  });
  assert.throws(() => {
    db.prepare(
      `INSERT INTO amendments (id, tenant_id, study_id, protocol_id, code, version)
       VALUES ('amnd_00000000000b', ?, 'stdy_00000000000b', 'ptcl_00000000000a', 'amend-b', 1)`,
    ).run(tenantA);
  });
  assert.throws(() => {
    db.prepare(
      `INSERT INTO plans (id, tenant_id, amendment_id, status, version, approved_by)
       VALUES ('plan_00000000000b', ?, 'amnd_00000000000a', 'draft', 1, NULL)`,
    ).run(tenantB);
  });
  db.prepare(
    `INSERT INTO tasks (id, tenant_id, study_id, site_id, amendment_id, obligation_code, version)
     VALUES ('task_00000000000a', ?, 'stdy_00000000000a', 'site_00000000000a', 'amnd_00000000000a', 'training', 1)`,
  ).run(tenantA);
  assert.throws(() => {
    db.prepare(
      `INSERT INTO tasks (id, tenant_id, study_id, site_id, amendment_id, obligation_code, version)
       VALUES ('task_00000000000b', ?, 'stdy_00000000000b', 'site_00000000000a', 'amnd_00000000000a', 'training', 1)`,
    ).run(tenantA);
  });
  assert.throws(() => {
    db.prepare(
      `INSERT INTO evidence (id, tenant_id, site_id, task_id, state, version, submitted_by, reviewed_by, rejection_reason)
       VALUES ('evdn_00000000000b', ?, 'site_00000000000a', 'task_00000000000a', 'submitted', 1, NULL, NULL, NULL)`,
    ).run(tenantB);
  });
  assert.throws(() => {
    db.prepare(
      `INSERT INTO activations
       (id, tenant_id, study_id, site_id, amendment_id, decision, readiness, actor_id, reason_code, version, created_at)
       VALUES ('actv_00000000000b', ?, 'stdy_00000000000b', 'site_00000000000a', 'amnd_00000000000a', 'activate', 'ready', 'actr_activator1', 'site-ready', 1, '2026-01-01T00:00:00Z')`,
    ).run(tenantA);
  });
  const sites = db.prepare("SELECT COUNT(*) AS n FROM sites").get() as { n: number };
  assert.equal(sites.n, 1);
  db.close();
});

test("version 1 data survives the tenant migration and an interruption does not", async () => {
  const pathName = file();
  assert.throws(
    () => openSqliteDatabase(pathName, { failTenantMigration: true }),
    /sqlite_migration_interrupted/,
  );
  const raw = new DatabaseSync(pathName);
  raw.exec("PRAGMA foreign_keys = ON");
  const version = raw.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as {
    version: number;
  };
  assert.equal(version.version, 1);
  raw
    .prepare(
      `INSERT INTO studies (id, tenant_id, code, status, version, created_by)
     VALUES ('stdy_00000000000a', ?, 'kept-study', 'active', 1, 'actr_operator01')`,
    )
    .run(tenantA);
  raw.close();
  const migrated = openSqliteDatabase(pathName);
  assert.equal(await countStudies(migrated, tenantA), 1);
  const again = openSqliteDatabase(pathName);
  assert.equal(await countStudies(again, tenantA), 1);
  migrated.close();
  again.close();
});
