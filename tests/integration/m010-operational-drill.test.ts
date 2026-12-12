import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { permissionsForRole } from "@trialrelay/domain";
import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import {
  backupSqliteDatabase,
  inspectSqliteDatabase,
  openSqliteDatabase,
  restoreSqliteDatabase,
  validateSqliteDatabase,
} from "@trialrelay/infrastructure";

test("ten backup and restore cycles keep one committed study", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "trialrelay-m010-drill-"));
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
      correlationId: "cor_m010drill01",
    }),
    { code: "m010-aurora", idempotencyKey: "idem_m010drill01" },
  );
  assert.equal(created.outcome, "applied");
  database.close();
  for (let cycle = 0; cycle < 10; cycle += 1) {
    const backup = path.join(dir, `backup-${String(cycle)}.sqlite`);
    const destination = path.join(dir, `restored-${String(cycle)}.sqlite`);
    assert.equal((await backupSqliteDatabase(source, backup)).outcome, "promoted");
    assert.equal(validateSqliteDatabase(backup), null);
    assert.equal((await restoreSqliteDatabase(backup, destination)).outcome, "restored");
    const snapshot = inspectSqliteDatabase(destination);
    assert.equal(snapshot.studies, 1);
    assert.equal(snapshot.idempotency, 1);
    assert.equal(snapshot.audits, 1);
    assert.equal(snapshot.auditChainOk, true);
    assert.equal(snapshot.foreignKeyViolations, 0);
    const reopened = openSqliteDatabase(destination);
    const listed = await new OperationalService(reopened).listStudies(
      createLocalTestExecutionContext({
        actorId: "actr_operator01",
        actorType: "human",
        tenantId: "tnt_m010tenant01",
        siteId: null,
        permissions,
        correlationId: "cor_m010drill02",
      }),
    );
    assert.equal(listed.outcome, "applied");
    assert.equal("value" in listed ? listed.value.length : 0, 1);
    reopened.close();
    assert.equal(
      validateSqliteDatabase(path.join(dir, `missing-${String(cycle)}.sqlite`)),
      "missing_database",
    );
  }
});
