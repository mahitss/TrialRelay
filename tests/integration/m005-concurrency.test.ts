import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { DEMO_MODE } from "../../apps/command-center/src/http-boundary.ts";
import { startCommandCenter } from "../../apps/command-center/src/server.ts";
import { DemoClient, errorCode } from "./demo-client.ts";

function waitUntil(ready: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const check = (): void => {
      if (ready()) {
        resolve();
        return;
      }
      setImmediate(check);
    };
    check();
  });
}

test("overlapping commands follow the single-process queue", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m005-concurrent-"));
  const file = path.join(directory, "synthetic-demo.json");
  const center = await startCommandCenter({ mode: DEMO_MODE, dataFile: file });
  const operator = new DemoClient(center.port);
  const reviewer = new DemoClient(center.port);
  try {
    await operator.open("operator");
    const portfolio = await operator.call("/api/portfolio");
    const study = (
      portfolio.json["value"] as {
        studies: { sites: { site: { id: string; code: string; version: number } }[] }[];
      }
    ).studies[0];
    const north = study?.sites.find((item) => item.site.code === "site-north");
    assert.ok(north);
    await reviewer.open("reviewer_north");
    const session = await reviewer.call("/api/session");
    const amendmentId = String(session.json["amendmentId"]);
    const site = await reviewer.call(
      `/api/site?siteId=${north.site.id}&amendmentId=${amendmentId}`,
    );
    const execution = site.json["value"] as {
      tasks: { id: string; obligationCode: string }[];
      evidence: { id: string; taskId: string; version: number; state: string }[];
    };
    const documents = execution.tasks.find((task) => task.obligationCode === "documents");
    const pharmacy = execution.tasks.find((task) => task.obligationCode === "pharmacy");
    const waiting = execution.evidence.find((item) => item.taskId === documents?.id);
    const rejected = execution.evidence.find((item) => item.taskId === pharmacy?.id);
    assert.ok(waiting);
    assert.ok(rejected);

    let entered = 0;
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    center.database.setTransactionHold(async () => {
      entered += 1;
      if (entered === 1) {
        await gate;
      }
    });
    const first = reviewer.call("/api/evidence/accept", "POST", {
      evidenceId: waiting.id,
      expectedVersion: waiting.version,
      idempotencyKey: "idem_m005_same_1",
    });
    const second = reviewer.call("/api/evidence/accept", "POST", {
      evidenceId: waiting.id,
      expectedVersion: waiting.version,
      idempotencyKey: "idem_m005_same_2",
    });
    await waitUntil(() => entered === 1);
    release();
    const accepted = await Promise.all([first, second]);
    const statuses = accepted.map((item) => item.status).sort();
    assert.deepEqual(statuses, [200, 409]);
    center.database.setTransactionHold(null);

    const contributor = new DemoClient(center.port);
    await contributor.open("contributor_north");
    const resubmitted = await contributor.call("/api/evidence/submit", "POST", {
      taskId: pharmacy?.id,
      idempotencyKey: "idem_m005_resubmit",
    });
    assert.equal(resubmitted.status, 200);
    const resubmittedValue = resubmitted.json["value"] as { id: string; version: number };
    const replayA = reviewer.call("/api/evidence/accept", "POST", {
      evidenceId: resubmittedValue.id,
      expectedVersion: resubmittedValue.version,
      idempotencyKey: "idem_m005_replay",
    });
    const replayB = reviewer.call("/api/evidence/accept", "POST", {
      evidenceId: resubmittedValue.id,
      expectedVersion: resubmittedValue.version,
      idempotencyKey: "idem_m005_replay",
    });
    const replayed = await Promise.all([replayA, replayB]);
    assert.equal(
      replayed.every((item) => item.status === 200),
      true,
    );
    assert.equal(
      replayed.some((item) => item.json["outcome"] === "duplicate"),
      true,
    );

    const conflict = await reviewer.call("/api/evidence/accept", "POST", {
      evidenceId: waiting.id,
      expectedVersion: waiting.version,
      idempotencyKey: "idem_m005_replay",
    });
    assert.equal(conflict.status, 409);
    assert.equal(errorCode(conflict.json), "idempotency_conflict");

    const read = operator.call("/api/portfolio");
    const mutate = reviewer.call("/api/evidence/reject", "POST", {
      evidenceId: waiting.id,
      expectedVersion: waiting.version + 1,
      reasonCode: "incomplete",
      idempotencyKey: "idem_m005_reject",
    });
    const overlapped = await Promise.all([read, mutate]);
    const readResult = overlapped[0];
    const mutateResult = overlapped[1];
    assert.ok(readResult);
    assert.ok(mutateResult);
    assert.equal(readResult.status, 200);
    assert.equal(mutateResult.status, 409);

    const after = await operator.call("/api/portfolio");
    const readySites = (after.json["value"] as { studies: { readySites: number }[] }).studies[0];
    assert.ok(readySites);
    assert.equal(readySites.readySites, 1);
  } finally {
    center.database.setTransactionHold(null);
    await center.close();
  }
});
