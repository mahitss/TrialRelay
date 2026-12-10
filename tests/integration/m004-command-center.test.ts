import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { DEMO_MODE } from "../../apps/command-center/src/http-boundary.ts";
import { startCommandCenter } from "../../apps/command-center/src/server.ts";

function base(port: number): string {
  return `http://127.0.0.1:${String(port)}`;
}

let cookie = "";
let csrf = "";
let activeFixture = "";

async function request(
  port: number,
  pathname: string,
  fixture: string,
  method = "GET",
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  if (fixture !== activeFixture) {
    const switched = await fetch(`${base(port)}/api/demo/session`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: base(port),
        ...(cookie === "" ? {} : { cookie, "x-csrf-token": csrf }),
      },
      body: JSON.stringify({ fixture }),
    });
    const switchedBody = (await switched.json()) as {
      csrfToken?: string;
      error?: { code: string };
    };
    if (!switched.ok) {
      return { status: switched.status, json: switchedBody };
    }
    const setCookie = switched.headers.get("set-cookie") ?? "";
    cookie = setCookie.split(";")[0] ?? "";
    csrf = switchedBody.csrfToken ?? "";
    activeFixture = fixture;
  }
  const response = await fetch(`${base(port)}${pathname}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: base(port),
      cookie,
      "x-csrf-token": csrf,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (pathname === "/api/demo/reset") {
    cookie = "";
    csrf = "";
    activeFixture = "";
  }
  return {
    status: response.status,
    json: (await response.json()) as Record<string, unknown>,
  };
}

interface SiteRow {
  site: { id: string; code: string; version: number; status: string };
  readiness: string;
}

interface PortfolioStudy {
  siteCount: number;
  readySites: number;
  blockedSites: number;
  awaitingReview: number;
  sites: SiteRow[];
}

function studyOf(json: Record<string, unknown>): PortfolioStudy {
  const value = json["value"] as { studies: PortfolioStudy[] };
  const study = value.studies[0];
  if (study === undefined) {
    throw new Error("missing study");
  }
  return study;
}

test("synthetic command center enforces the operational boundary", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m004-"));
  const dataFile = path.join(directory, "synthetic-demo.json");
  await assert.rejects(
    () =>
      startCommandCenter({
        mode: "production",
        dataFile: path.join(directory, "synthetic-demo.json"),
      }),
    /demo_mode_required/,
  );
  const corruptDir = path.join(directory, "corrupt");
  mkdirSync(corruptDir);
  const corrupt = path.join(corruptDir, "synthetic-demo.json");
  writeFileSync(corrupt, "{");
  await assert.rejects(() => startCommandCenter({ mode: DEMO_MODE, dataFile: corrupt }));
  assert.equal(readFileSync(corrupt, "utf8"), "{");

  const center = await startCommandCenter({ mode: DEMO_MODE, dataFile });
  try {
    const portfolio = await request(center.port, "/api/portfolio", "operator");
    assert.equal(portfolio.status, 200);
    const initial = studyOf(portfolio.json);
    assert.equal(initial.siteCount, 2);
    assert.equal(initial.readySites, 0);
    assert.equal(initial.blockedSites, 2);
    assert.ok(initial.awaitingReview >= 1);
    const north = initial.sites.find((item) => item.site.code === "site-north");
    const south = initial.sites.find((item) => item.site.code === "site-south");
    assert.ok(north);
    assert.ok(south);

    const session = await request(center.port, "/api/session", "contributor_north");
    const sessionBody = session.json;
    assert.equal(sessionBody["mode"], "synthetic_demo");
    const amendmentId = String(sessionBody["amendmentId"]);
    const northSite = await request(
      center.port,
      `/api/site?siteId=${north.site.id}&amendmentId=${amendmentId}`,
      "contributor_north",
    );
    assert.equal(northSite.status, 200);
    const execution = northSite.json["value"] as {
      tasks: { id: string; obligationCode: string }[];
      evidence: { id: string; taskId: string; state: string; version: number }[];
    };
    const documents = execution.tasks.find((task) => task.obligationCode === "documents");
    const pharmacy = execution.tasks.find((task) => task.obligationCode === "pharmacy");
    const southTask = await request(
      center.port,
      `/api/site?siteId=${south.site.id}&amendmentId=${amendmentId}`,
      "contributor_south",
    );
    const southExecution = southTask.json["value"] as { tasks: { id: string }[] };
    assert.ok(documents);
    assert.ok(pharmacy);
    const waiting = execution.evidence.find((item) => item.taskId === documents.id);
    const rejected = execution.evidence.find((item) => item.taskId === pharmacy.id);
    assert.equal(waiting?.state, "submitted");
    assert.equal(rejected?.state, "rejected");
    assert.ok(waiting);
    assert.ok(rejected);

    const otherSite = await request(
      center.port,
      `/api/site?siteId=${south.site.id}&amendmentId=${amendmentId}`,
      "contributor_north",
    );
    assert.equal(otherSite.status, 404);
    const crossSubmit = await request(
      center.port,
      "/api/evidence/submit",
      "contributor_north",
      "POST",
      {
        taskId: southExecution.tasks[0]?.id,
        idempotencyKey: "idem_m004_cross01",
      },
    );
    assert.equal(crossSubmit.status, 404);

    const spoofed = await request(center.port, "/api/evidence/accept", "reviewer_north", "POST", {
      evidenceId: waiting.id,
      expectedVersion: waiting.version,
      idempotencyKey: "idem_m004_spoof01",
      actorId: "actr_spoof0001",
    });
    assert.equal(spoofed.status, 400);
    const extra = await request(center.port, "/api/evidence/accept", "reviewer_north", "POST", {
      evidenceId: waiting.id,
      expectedVersion: waiting.version,
      idempotencyKey: "idem_m004_extra01",
      note: "unexpected",
    });
    assert.equal(extra.status, 400);
    const unknownFixture = await request(center.port, "/api/portfolio", "administrator");
    assert.equal(unknownFixture.status, 403);
    const foreignStudy = await request(
      center.port,
      "/api/study?studyId=stdy_othertenant1",
      "operator",
    );
    assert.equal(foreignStudy.status, 404);

    const ai = await request(center.port, "/api/evidence/accept", "hostile_ai", "POST", {
      evidenceId: waiting.id,
      expectedVersion: waiting.version,
      idempotencyKey: "idem_m004_ai_0001",
    });
    assert.equal(ai.status, 403);
    const contributorActivate = await request(
      center.port,
      "/api/activation",
      "contributor_north",
      "POST",
      {
        siteId: north.site.id,
        amendmentId,
        expectedSiteVersion: north.site.version,
        reasonCode: "site-ready",
        idempotencyKey: "idem_m004_contrib1",
      },
    );
    assert.equal(contributorActivate.status, 403);
    const systemActivate = await request(center.port, "/api/activation", "hostile_system", "POST", {
      siteId: north.site.id,
      amendmentId,
      expectedSiteVersion: north.site.version,
      reasonCode: "site-ready",
      idempotencyKey: "idem_m004_system1",
    });
    assert.equal(systemActivate.status, 403);
    const blocked = await request(center.port, "/api/activation", "activator_north", "POST", {
      siteId: north.site.id,
      amendmentId,
      expectedSiteVersion: north.site.version,
      reasonCode: "site-ready",
      idempotencyKey: "idem_m004_block01",
    });
    assert.equal(blocked.status, 409);
    assert.equal((blocked.json["error"] as { code: string }).code, "readiness_blocked");

    const accepted = await request(center.port, "/api/evidence/accept", "reviewer_north", "POST", {
      evidenceId: waiting.id,
      expectedVersion: waiting.version,
      idempotencyKey: "idem_m004_accept1",
    });
    assert.equal(accepted.status, 200);
    const replayDenied = await request(
      center.port,
      "/api/evidence/accept",
      "contributor_north",
      "POST",
      {
        evidenceId: waiting.id,
        expectedVersion: waiting.version,
        idempotencyKey: "idem_m004_accept1",
      },
    );
    assert.equal(replayDenied.status, 403);
    const replayPayload = await request(
      center.port,
      "/api/evidence/accept",
      "reviewer_north",
      "POST",
      {
        evidenceId: rejected.id,
        expectedVersion: rejected.version,
        idempotencyKey: "idem_m004_accept1",
      },
    );
    assert.equal(replayPayload.status, 409);
    const stale = await request(center.port, "/api/evidence/accept", "reviewer_north", "POST", {
      evidenceId: waiting.id,
      expectedVersion: 0,
      idempotencyKey: "idem_m004_stale01",
    });
    assert.equal(stale.status, 409);
    const again = await request(center.port, "/api/evidence/submit", "contributor_north", "POST", {
      taskId: documents.id,
      idempotencyKey: "idem_m004_resub01",
    });
    assert.equal(again.status, 409);
    const missing = await request(center.port, "/api/evidence/accept", "reviewer_north", "POST", {
      evidenceId: "evdn_notsubmitted",
      expectedVersion: 1,
      idempotencyKey: "idem_m004_missing1",
    });
    assert.equal(missing.status, 404);

    const resubmitted = await request(
      center.port,
      "/api/evidence/submit",
      "contributor_north",
      "POST",
      {
        taskId: pharmacy.id,
        idempotencyKey: "idem_m004_pharm01",
      },
    );
    assert.equal(resubmitted.status, 200);
    const resubmittedValue = resubmitted.json["value"] as { id: string; version: number };
    const pharmacyAccepted = await request(
      center.port,
      "/api/evidence/accept",
      "reviewer_north",
      "POST",
      {
        evidenceId: resubmittedValue.id,
        expectedVersion: resubmittedValue.version,
        idempotencyKey: "idem_m004_pharm02",
      },
    );
    assert.equal(pharmacyAccepted.status, 200);

    const ready = await request(center.port, "/api/readiness", "activator_north", "POST", {
      siteId: north.site.id,
      amendmentId,
    });
    assert.equal(ready.status, 200);
    const readyValue = ready.json["value"] as { outcome: string; blockers: unknown[] };
    assert.equal(readyValue.outcome, "ready");
    assert.equal(readyValue.blockers.length, 0);
    const southBlocked = await request(center.port, "/api/activation", "activator_south", "POST", {
      siteId: south.site.id,
      amendmentId,
      expectedSiteVersion: south.site.version,
      reasonCode: "site-ready",
      idempotencyKey: "idem_m004_south01",
    });
    assert.equal(southBlocked.status, 409);
    const activated = await request(center.port, "/api/activation", "activator_north", "POST", {
      siteId: north.site.id,
      amendmentId,
      expectedSiteVersion: north.site.version,
      reasonCode: "site-ready",
      idempotencyKey: "idem_m004_north01",
    });
    assert.equal(activated.status, 200);
    const staleActivation = await request(
      center.port,
      "/api/activation",
      "activator_north",
      "POST",
      {
        siteId: north.site.id,
        amendmentId,
        expectedSiteVersion: north.site.version,
        reasonCode: "site-ready",
        idempotencyKey: "idem_m004_north02",
      },
    );
    assert.equal(staleActivation.status, 409);

    const after = studyOf((await request(center.port, "/api/portfolio", "operator")).json);
    const activatedNorth = after.sites.find((item) => item.site.code === "site-north");
    assert.ok(activatedNorth);
    assert.equal(activatedNorth.site.status, "activated");
    assert.equal(activatedNorth.readiness, "ready");
    const history = await request(center.port, "/api/audit", "operator");
    const events = history.json["value"] as { operation: string }[];
    const operations = events.map((event) => event.operation);
    assert.ok(operations.indexOf("study_create") < operations.indexOf("activate"));
    assert.ok(operations.includes("code_accept"));

    const reset = await request(center.port, "/api/demo/reset", "operator", "POST", {});
    assert.equal(reset.status, 200);
    const restored = studyOf((await request(center.port, "/api/portfolio", "operator")).json);
    assert.equal(
      restored.sites.find((item) => item.site.code === "site-north")?.site.status,
      "registered",
    );
    assert.equal(readFileSync(corrupt, "utf8"), "{");
  } finally {
    await center.close();
  }
});
