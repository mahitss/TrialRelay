import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { DatabaseSync } from "node:sqlite";

function directory(): string {
  return mkdtempSync(path.join(tmpdir(), "trialrelay-m0102-read-"));
}

function count(db: DatabaseSync): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM marker").get() as { n: number | bigint };
  return typeof row.n === "bigint" ? Number(row.n) : row.n;
}

for (let round = 0; round < 10; round += 1) {
  test(`reader started before commit keeps its snapshot, round ${String(round)}`, () => {
    const file = path.join(directory(), "live.sqlite");
    const writer = new DatabaseSync(file);
    writer.exec("PRAGMA journal_mode = WAL");
    writer.exec("CREATE TABLE marker (id INTEGER)");
    writer.exec("INSERT INTO marker VALUES (1)");
    const reader = new DatabaseSync(file);
    reader.exec("BEGIN");
    assert.equal(count(reader), 1);
    writer.exec("BEGIN IMMEDIATE");
    writer.exec("INSERT INTO marker VALUES (2)");
    writer.exec("COMMIT");
    assert.equal(count(reader), 1);
    reader.exec("COMMIT");
    reader.close();
    const fresh = new DatabaseSync(file);
    assert.equal(count(fresh), 2);
    fresh.close();
    writer.close();
  });
}

test("a reader opened during an uncommitted write does not see that row", () => {
  const file = path.join(directory(), "live.sqlite");
  const writer = new DatabaseSync(file);
  writer.exec("PRAGMA journal_mode = WAL");
  writer.exec("CREATE TABLE marker (id INTEGER)");
  writer.exec("INSERT INTO marker VALUES (1)");
  writer.exec("BEGIN IMMEDIATE");
  writer.exec("INSERT INTO marker VALUES (2)");
  const reader = new DatabaseSync(file);
  reader.exec("BEGIN");
  assert.equal(count(reader), 1);
  writer.exec("COMMIT");
  assert.equal(count(reader), 1);
  reader.exec("COMMIT");
  reader.close();
  const fresh = new DatabaseSync(file);
  assert.equal(count(fresh), 2);
  fresh.close();
  writer.close();
});
