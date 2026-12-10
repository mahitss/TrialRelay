import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { assertDedicatedDemoFile } from "../../apps/command-center/src/demo-path.ts";
import { DEMO_MODE } from "../../apps/command-center/src/http-boundary.ts";
import { startCommandCenter } from "../../apps/command-center/src/server.ts";
import { nodeFileStore, type FileStore } from "@trialrelay/infrastructure";
import { DemoClient, errorCode } from "./demo-client.ts";

test("reset waits until the in-flight mutation commits", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m005-reset-race-"));
  const file = path.join(directory, "synthetic-demo.json");
  const center = await startCommandCenter({ mode: DEMO_MODE, dataFile: file });
  let release = (): void => undefined;
  try {
    const operator = new DemoClient(center.port);
    const reviewer = new DemoClient(center.port);
    await operator.open("operator");
    await reviewer.open("reviewer_north");
    const session = await reviewer.call("/api/session");
    const site = await reviewer.call(
      `/api/site?siteId=${String(session.json["siteId"])}&amendmentId=${String(session.json["amendmentId"])}`,
    );
    const evidence = (
      site.json["value"] as { evidence: { id: string; state: string; version: number }[] }
    ).evidence.find((item) => item.state === "submitted");
    assert.ok(evidence);
    let entered = 0;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    center.database.setTransactionHold(async () => {
      entered += 1;
      if (entered === 1) {
        await gate;
      }
    });
    const pending = reviewer.call("/api/evidence/accept", "POST", {
      evidenceId: evidence.id,
      expectedVersion: evidence.version,
      idempotencyKey: "idem_m005_reset_race",
    });
    for (let attempt = 0; attempt < 100 && entered === 0; attempt += 1) {
      await new Promise<void>((resolve) => {
        setImmediate(() => {
          resolve();
        });
      });
    }
    assert.equal(entered, 1);
    const reset = operator.call("/api/demo/reset", "POST", {});
    release();
    const [accepted, restored] = await Promise.all([pending, reset]);
    assert.equal(accepted.status, 200);
    assert.equal(restored.status, 200);
    const again = await operator.open("operator");
    assert.equal(again.status, 200);
    const portfolio = await operator.call("/api/portfolio");
    const study = (portfolio.json["value"] as { studies: { awaitingReview: number }[] }).studies[0];
    assert.equal(study?.awaitingReview, 1);
  } finally {
    release();
    center.database.setTransactionHold(null);
    await center.forceStop();
  }
});

test("demo path rejects a symlink and a foreign file name", () => {
  assert.throws(() => {
    assertDedicatedDemoFile("synthetic-demo.json", () => ({ isSymbolicLink: () => true }));
  }, /demo_path_rejected/);
  assert.throws(() => {
    assertDedicatedDemoFile(path.join("tmp", "other.json"));
  }, /demo_path_rejected/);
});

test("reset restores the seed, invalidates sessions, and preserves a failed pre-commit", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m005-reset-"));
  const file = path.join(directory, "synthetic-demo.json");
  let failWrite = false;
  let failCleanup = false;
  const inner = nodeFileStore();
  const store: FileStore = {
    exists: (target) => inner.exists(target),
    read: (target) => inner.read(target),
    list: (directoryPath) => inner.list(directoryPath),
    rename: (from, to) => {
      inner.rename(from, to);
    },
    write: (target, data) => {
      if (failWrite && target.endsWith(".tmp")) {
        throw new Error("disk");
      }
      inner.write(target, data);
    },
    remove: (target) => {
      if (failCleanup && target.endsWith(".commit")) {
        throw new Error("cleanup");
      }
      inner.remove(target);
    },
  };
  const center = await startCommandCenter({ mode: DEMO_MODE, dataFile: file, fileStore: store });
  try {
    const operator = new DemoClient(center.port);
    const contributor = new DemoClient(center.port);
    await operator.open("operator");
    await contributor.open("contributor_north");
    const denied = await contributor.call("/api/demo/reset", "POST", {});
    assert.equal(denied.status, 403);
    const unsafe = await operator.call("/api/demo/reset", "POST", { path: "C:\\Windows\\win.ini" });
    assert.equal(unsafe.status, 400);
    assert.equal(readFileSync(file, "utf8").includes("aurora-01"), true);

    const oldCookie = operator.cookie;
    const reset = await operator.call("/api/demo/reset", "POST", {});
    assert.equal(reset.status, 200, JSON.stringify(reset.json));
    assert.equal(reset.json["cleanup"], "clean");
    const stale = await operator.raw("/api/portfolio", "GET", undefined, { cookie: oldCookie });
    assert.equal(stale.status, 401);
    await operator.open("operator");
    const again = await operator.call("/api/demo/reset", "POST", {});
    assert.equal(again.status, 200);

    failWrite = true;
    await operator.open("operator");
    const before = readFileSync(file, "utf8");
    const blocked = await operator.call("/api/demo/reset", "POST", {});
    assert.equal(blocked.status, 500);
    assert.equal(errorCode(blocked.json), "persistence_failure");
    assert.equal(readFileSync(file, "utf8"), before);
    failWrite = false;
    const still = await operator.call("/api/portfolio");
    assert.equal(still.status, 200);

    failWrite = false;
    failCleanup = true;
    const cleaned = await operator.call("/api/demo/reset", "POST", {});
    assert.equal(cleaned.status, 200);
    assert.equal(cleaned.json["cleanup"], "cleanup_failed");
    assert.equal(cleaned.json["committed"], true);
  } finally {
    await center.close();
  }
});
