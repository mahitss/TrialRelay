import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, watch } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { DatabaseSync } from "node:sqlite";

const worker = fileURLToPath(new URL("./m010-1-hold-worker.ts", import.meta.url));

test("a second connection hits the busy timeout and does not see an uncommitted row", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "trialrelay-m0101-busy-"));
  const file = path.join(dir, "live.sqlite");
  const ready = path.join(dir, "ready");
  const setup = new DatabaseSync(file);
  setup.exec("PRAGMA journal_mode = WAL");
  setup.exec("CREATE TABLE marker (id INTEGER)");
  setup.exec("INSERT INTO marker VALUES (1)");
  setup.close();
  const child = spawn(
    process.execPath,
    ["--experimental-strip-types", worker, JSON.stringify({ file, readyFile: ready })],
    { stdio: ["pipe", "ignore", "ignore"] },
  );
  await new Promise<void>((resolve, reject) => {
    const watcher = watch(dir, () => {
      if (!existsSync(ready)) {
        return;
      }
      watcher.close();
      clearTimeout(timer);
      resolve();
    });
    const timer = setTimeout(() => {
      watcher.close();
      child.kill();
      reject(new Error("holder did not start"));
    }, 8000);
  });
  const waiter = new DatabaseSync(file);
  waiter.exec("PRAGMA busy_timeout = 200");
  const started = performance.now();
  assert.throws(() => {
    waiter.exec("BEGIN IMMEDIATE");
  }, /database is locked/);
  const elapsed = performance.now() - started;
  assert.ok(elapsed >= 150);
  const reader = new DatabaseSync(file);
  reader.exec("BEGIN");
  const during = reader.prepare("SELECT id FROM marker").get() as { id: number };
  assert.equal(during.id, 1);
  reader.exec("COMMIT");
  reader.close();
  child.stdin.write("go\n");
  await new Promise<void>((resolve, reject) => {
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(String(code)));
    });
  });
  waiter.close();
  const after = new DatabaseSync(file);
  const row = after.prepare("SELECT COUNT(*) AS n FROM marker").get() as { n: number };
  after.close();
  assert.equal(row.n, 1);
});
