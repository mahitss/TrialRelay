import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { permissionsForRole } from "@trialrelay/domain";
import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import { backupSqliteDatabase, openSqliteDatabase } from "@trialrelay/infrastructure";

const tenant = "tnt_m0102tenant1";

async function sourceFile(dir: string, round: number): Promise<string> {
  const file = path.join(dir, `source-${String(round)}.sqlite`);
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
      correlationId: "cor_m0102lock01",
    }),
    {
      code: `m0102-r${String(round)}`,
      idempotencyKey: `idem_m0102r${String(round).padStart(4, "0")}`,
    },
  );
  assert.equal(created.outcome, "applied");
  database.close();
  return file;
}

for (let round = 0; round < 10; round += 1) {
  test(`lock replaced after the token check is not unlinked, round ${String(round)}`, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "trialrelay-m0102-lock-"));
    const source = await sourceFile(dir, round);
    const destination = path.join(dir, "backup.sqlite");
    const foreign = `trialrelay-operation-lock-v1\n${"cd".repeat(32)}\n111\nbackup\n`;
    const result = await backupSqliteDatabase(source, destination, {
      beforeUnlink() {
        writeFileSync(`${destination}.tr-operation`, foreign);
      },
    });
    assert.deepEqual(result, { outcome: "failed", code: "lock_not_owned" });
    assert.equal(readFileSync(`${destination}.tr-operation`, "utf8"), foreign);
  });
}
