import assert from "node:assert/strict";
import test from "node:test";

import { sqliteVersion } from "@trialrelay/infrastructure";

test("local Node 24 can open the bundled SQLite engine", () => {
  const major = Number(process.version.slice(1).split(".")[0]);
  assert.ok(major >= 24);
  const version = sqliteVersion();
  assert.equal(typeof version, "string");
  assert.ok(version.length > 0);
});
