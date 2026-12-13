import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { planStatuses } from "@trialrelay/domain";
import { validateSqliteDatabase } from "@trialrelay/infrastructure";
import { DatabaseSync } from "node:sqlite";

import { buildTemplates, corruptions, type Templates } from "./m010-3-fixtures.ts";

let templates: Templates;

test.before(async () => {
  templates = await buildTemplates(mkdtempSync(path.join(tmpdir(), "trialrelay-m0103-sem-")));
});

test("a service-built chain passes snapshot validation", () => {
  assert.equal(validateSqliteDatabase(templates.activated), null);
  assert.equal(validateSqliteDatabase(templates.submitted), null);
  assert.equal(validateSqliteDatabase(templates.accepted), null);
  assert.equal(validateSqliteDatabase(templates.study), null);
});

for (const item of corruptions) {
  test(item.name, () => {
    const file = copyOf(templates.activated);
    item.apply(file);
    assert.equal(validateSqliteDatabase(file), item.code, item.name);
  });
}

test("task version above one passes", () => {
  const file = copyOf(templates.activated);
  const db = new DatabaseSync(file);
  db.exec("UPDATE tasks SET version = 4");
  db.close();
  assert.equal(validateSqliteDatabase(file), null);
});

for (const status of planStatuses) {
  test(`plan status ${status} passes`, () => {
    const file = copyOf(templates.activated);
    const db = new DatabaseSync(file);
    db.prepare("UPDATE plans SET status = ?, approved_by = ?").run(
      status,
      status === "approved" ? "actr_operator01" : null,
    );
    db.close();
    assert.equal(validateSqliteDatabase(file), null);
  });
}

test("null plan status is rejected by the table and the stored status stays approved", () => {
  const file = copyOf(templates.activated);
  const before = readFileSync(file);
  const db = new DatabaseSync(file);
  try {
    assert.throws(() => {
      db.exec("UPDATE plans SET status = NULL");
    });
  } finally {
    db.close();
  }
  const check = new DatabaseSync(file);
  const row = check.prepare("SELECT status FROM plans").get() as { status: string };
  check.close();
  assert.equal(row.status, "approved");
  assert.equal(validateSqliteDatabase(file), null);
  assert.equal(readFileSync(file).equals(before), true);
});

test("a duplicate idempotency key is rejected by the primary key", () => {
  const file = copyOf(templates.activated);
  const db = new DatabaseSync(file);
  const before = db.prepare("SELECT COUNT(*) AS n FROM idempotency").get() as { n: number };
  try {
    assert.throws(() => {
      db.exec(
        `INSERT INTO idempotency
           (tenant_id, key, actor_id, command_type, fingerprint, outcome, entity_id, correlation_id, created_at)
         SELECT tenant_id, key, actor_id, command_type, fingerprint, outcome, entity_id, correlation_id, created_at
         FROM idempotency`,
      );
    });
  } finally {
    db.close();
  }
  const check = new DatabaseSync(file);
  const after = check.prepare("SELECT COUNT(*) AS n FROM idempotency").get() as { n: number };
  check.close();
  assert.equal(after.n, before.n);
  assert.equal(validateSqliteDatabase(file), null);
});

function copyOf(source: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "trialrelay-m0103-case-"));
  const file = path.join(dir, "case.sqlite");
  copyFileSync(source, file);
  return file;
}
