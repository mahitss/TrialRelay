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
import { openSqliteDatabase, validateSqliteDatabase } from "@trialrelay/infrastructure";
import { DatabaseSync } from "node:sqlite";

const tenantA = "tnt_m0103tenant1";
const tenantB = "tnt_m0103tenant2";

test("a committed study and its audit are one transaction", async () => {
  const { file, service, database } = opened();
  const created = await service.createStudy(actor("study_operator", "actr_operator01", tenantA), {
    code: "audit-study",
    idempotencyKey: "idem_m0103aud001",
  });
  assert.equal(created.outcome, "applied");
  const counts = read(file);
  assert.equal(counts.studies, 1);
  assert.equal(counts.audits, 1);
  assert.equal(counts.links, 1);
  assert.equal(counts.idempotency, 1);
  database.close();
  assert.equal(validateSqliteDatabase(file), null);
});

test("audit append and audit link failures roll back the study", async () => {
  const { file, service, database } = opened();
  const operator = actor("study_operator", "actr_operator01", tenantA);
  database.setFaults({ failNextAuditAppend: true });
  await assert.rejects(
    () =>
      service.createStudy(operator, { code: "audit-study", idempotencyKey: "idem_m0103aud002" }),
    /audit_append_failed/,
  );
  assert.equal(read(file).studies, 0);
  database.setFaults({ failAfterAuditRow: true });
  await assert.rejects(
    () =>
      service.createStudy(operator, { code: "audit-study", idempotencyKey: "idem_m0103aud003" }),
    /audit_link_failed/,
  );
  assert.equal(read(file).studies, 0);
  assert.equal(read(file).audits, 0);
  database.close();
});

test("replay, conflict, and an unauthorized caller do not create a second study", async () => {
  const { file, service, database } = opened();
  const operator = actor("study_operator", "actr_operator01", tenantA);
  const created = await service.createStudy(operator, {
    code: "audit-study",
    idempotencyKey: "idem_m0103aud004",
  });
  assert.equal(created.outcome, "applied");
  const duplicate = await service.createStudy(operator, {
    code: "audit-study",
    idempotencyKey: "idem_m0103aud004",
  });
  assert.equal(duplicate.outcome, "duplicate");
  const conflict = await service.createStudy(operator, {
    code: "other-study",
    idempotencyKey: "idem_m0103aud004",
  });
  assert.equal(conflict.outcome, "conflict");
  assert.equal("value" in conflict, false);
  const replay = await service.createStudy(actor("study_reader", "actr_reader0001", tenantA), {
    code: "audit-study",
    idempotencyKey: "idem_m0103aud004",
  });
  assert.equal(replay.outcome, "denied");
  assert.equal("value" in replay, false);
  assert.equal(read(file).studies, 1);
  assert.equal(read(file).idempotency, 1);
  database.close();
  assert.equal(validateSqliteDatabase(file), null);
});

test("the same idempotency key in two tenants creates two studies", async () => {
  const { file, service, database } = opened();
  const first = await service.createStudy(actor("study_operator", "actr_operator01", tenantA), {
    code: "tenant-one",
    idempotencyKey: "idem_m0103share1",
  });
  const second = await service.createStudy(actor("study_operator", "actr_operator01", tenantB), {
    code: "tenant-two",
    idempotencyKey: "idem_m0103share1",
  });
  assert.equal(first.outcome, "applied");
  assert.equal(second.outcome, "applied");
  assert.equal(read(file).studies, 2);
  assert.equal(read(file).idempotency, 2);
  database.close();
  assert.equal(validateSqliteDatabase(file), null);
});

test("a commit acknowledgement is not returned as a new applied result", async () => {
  const { file, service, database } = opened();
  const operator = actor("study_operator", "actr_operator01", tenantA);
  database.setFaults({ failCommit: "after" });
  await assert.rejects(
    () =>
      service.createStudy(operator, { code: "audit-study", idempotencyKey: "idem_m0103aud005" }),
    /sqlite_commit_acknowledged/,
  );
  assert.equal(read(file).studies, 1);
  const replay = await service.createStudy(operator, {
    code: "audit-study",
    idempotencyKey: "idem_m0103aud005",
  });
  assert.equal(replay.outcome, "duplicate");
  assert.equal(read(file).studies, 1);
  database.close();
});

test("audit positions stay unique for competing outcomes in one process", async () => {
  const { file, service, database } = opened();
  const operator = actor("study_operator", "actr_operator01", tenantA);
  assert.equal(
    (
      await service.createStudy(operator, {
        code: "audit-study",
        idempotencyKey: "idem_m0103aud006",
      })
    ).outcome,
    "applied",
  );
  assert.equal(
    (
      await service.createStudy(operator, {
        code: "other-study",
        idempotencyKey: "idem_m0103aud006",
      })
    ).outcome,
    "conflict",
  );
  const counts = read(file);
  assert.equal(counts.audits, 2);
  assert.equal(counts.links, 2);
  assert.equal(counts.distinctPositions, 2);
  database.close();
  assert.equal(validateSqliteDatabase(file), null);
});

function opened(): {
  file: string;
  service: OperationalService;
  database: ReturnType<typeof openSqliteDatabase>;
} {
  const file = path.join(
    mkdtempSync(path.join(tmpdir(), "trialrelay-m0103-audit-")),
    "operational.sqlite",
  );
  const database = openSqliteDatabase(file);
  return { file, service: new OperationalService(database), database };
}

function actor(role: string, actorId: string, tenant: string): TrustedExecutionContext {
  const permissions = permissionsForRole(role);
  if (permissions === null) {
    throw new Error(role);
  }
  return createLocalTestExecutionContext({
    actorId,
    actorType: "human",
    tenantId: tenant,
    siteId: null,
    permissions,
    correlationId: "cor_m0103audit1",
  });
}

function read(file: string): {
  studies: number;
  audits: number;
  links: number;
  idempotency: number;
  distinctPositions: number;
} {
  const db = new DatabaseSync(file);
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM studies) AS studies,
         (SELECT COUNT(*) FROM audits) AS audits,
         (SELECT COUNT(*) FROM audit_links) AS links,
         (SELECT COUNT(*) FROM idempotency) AS idempotency,
         (SELECT COUNT(DISTINCT position) FROM audits) AS distinctPositions`,
    )
    .get() as Record<string, number | bigint>;
  db.close();
  return {
    studies: numberOf(row["studies"]),
    audits: numberOf(row["audits"]),
    links: numberOf(row["links"]),
    idempotency: numberOf(row["idempotency"]),
    distinctPositions: numberOf(row["distinctPositions"]),
  };
}

function numberOf(value: number | bigint | undefined): number {
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "number") {
    return value;
  }
  throw new Error("missing count");
}
