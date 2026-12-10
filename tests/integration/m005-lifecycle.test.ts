import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { DEMO_MODE } from "../../apps/command-center/src/http-boundary.ts";
import { startCommandCenter } from "../../apps/command-center/src/server.ts";
import { DemoClient } from "./demo-client.ts";

test("startup refuses recovery candidates and shutdown finishes the active request", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m005-life-"));
  const file = path.join(directory, "synthetic-demo.json");
  const first = await startCommandCenter({ mode: DEMO_MODE, dataFile: file });
  await first.close();
  writeFileSync(`${file}.holding`, "candidate");
  await assert.rejects(() => startCommandCenter({ mode: DEMO_MODE, dataFile: file }));
  writeFileSync(`${file}.tmp`, "temporary");
  await assert.rejects(() => startCommandCenter({ mode: DEMO_MODE, dataFile: file }));

  const clean = path.join(directory, "clean", "synthetic-demo.json");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(path.dirname(clean));
  const center = await startCommandCenter({ mode: DEMO_MODE, dataFile: clean });
  let release = (): void => undefined;
  try {
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const client = new DemoClient(center.port);
    await client.open("reviewer_north");
    const session = await client.call("/api/session");
    const site = await client.call(
      `/api/site?siteId=${String(session.json["siteId"])}&amendmentId=${String(session.json["amendmentId"])}`,
    );
    const evidence = (
      site.json["value"] as { evidence: { id: string; state: string; version: number }[] }
    ).evidence.find((item) => item.state === "submitted");
    assert.ok(evidence);
    let entered = 0;
    center.database.setTransactionHold(async () => {
      entered += 1;
      if (entered === 1) {
        await gate;
      }
    });
    let done: { status: number; json: Record<string, unknown> } | null = null;
    const pending = client
      .call("/api/evidence/accept", "POST", {
        evidenceId: evidence.id,
        expectedVersion: evidence.version,
        idempotencyKey: "idem_m005_shutdown",
      })
      .then((value) => {
        done = value;
        return value;
      });
    await waitUntil(() => entered === 1 || done !== null);
    assert.equal(entered, 1, JSON.stringify(done));
    release();
    const result = await pending;
    await center.close();
    assert.equal(result.status, 200);
  } finally {
    release();
    center.database.setTransactionHold(null);
    await center.forceStop();
  }
});

async function waitUntil(ready: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (ready()) {
      return;
    }
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
  throw new Error("barrier was not entered");
}
