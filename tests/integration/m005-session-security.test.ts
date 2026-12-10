import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { DEMO_MODE } from "../../apps/command-center/src/http-boundary.ts";
import { randomSessionId } from "../../apps/command-center/src/demo-session.ts";
import { startCommandCenter } from "../../apps/command-center/src/server.ts";
import { DemoClient, errorCode } from "./demo-client.ts";

test("demo sessions are server-managed and fail closed", async () => {
  const ids = new Set([randomSessionId(), randomSessionId()]);
  assert.equal(ids.size, 2);
  for (const id of ids) {
    assert.equal(id.length >= 32, true);
  }
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m005-session-"));
  const file = path.join(directory, "synthetic-demo.json");
  let now = 0;
  const center = await startCommandCenter({
    mode: DEMO_MODE,
    dataFile: file,
    clock: { now: () => now },
  });
  try {
    const missing = await fetch(`http://127.0.0.1:${String(center.port)}/api/portfolio`);
    const missingBody = (await missing.json()) as Record<string, unknown>;
    assert.equal(missing.status, 401);
    assert.equal(errorCode(missingBody), "session_invalid");

    const client = new DemoClient(center.port);
    const opened = await client.open("operator");
    assert.equal(opened.status, 200);
    assert.equal(opened.json["authenticated"], false);
    assert.equal(opened.json["banner"], "LOCAL SYNTHETIC DEMO — NOT AUTHENTICATED");
    assert.ok(opened.setCookie);
    assert.equal(opened.setCookie.includes("HttpOnly"), true);
    assert.equal(opened.setCookie.includes("SameSite=Strict"), true);
    assert.equal(
      JSON.stringify(opened.json).includes(client.cookie.split("=")[1] ?? "missing"),
      false,
    );

    const forged = await client.raw("/api/portfolio", "GET", undefined, {
      cookie: "tr_demo_session=forged-session-value",
    });
    assert.equal(forged.status, 401);
    assert.equal(errorCode(forged.json), "session_invalid");

    const portfolio = await client.call("/api/portfolio");
    assert.equal(portfolio.status, 200);

    now = 15 * 60 * 1000 + 1;
    const expired = await client.call("/api/portfolio");
    assert.equal(expired.status, 401);
    assert.equal(errorCode(expired.json), "session_expired");

    now = 0;
    const again = await client.open("operator");
    assert.equal(again.status, 200);
    const previous = client.cookie;
    await client.open("contributor_north");
    const reused = await client.raw("/api/portfolio", "GET", undefined, { cookie: previous });
    assert.equal(reused.status, 401);

    const unknown = await client.raw(
      "/api/demo/session",
      "POST",
      { fixture: "administrator" },
      { origin: client.origin(), cookie: client.cookie, "x-csrf-token": client.csrf },
    );
    assert.equal(unknown.status, 403);
    assert.equal(errorCode(unknown.json), "permission_denied");

    const crossSite = await client.raw(
      "/api/demo/session",
      "POST",
      { fixture: "reviewer_north" },
      { origin: "https://evil.example", cookie: client.cookie, "x-csrf-token": client.csrf },
    );
    assert.equal(crossSite.status, 403);
    assert.equal(errorCode(crossSite.json), "csrf_failed");
    const still = await client.call("/api/session");
    assert.equal(still.json["fixture"], "contributor_north");

    await assert.rejects(
      () => startCommandCenter({ mode: "production", dataFile: file }),
      /demo_mode_required/,
    );
    await assert.rejects(
      () => startCommandCenter({ mode: DEMO_MODE, dataFile: file, host: "0.0.0.0" }),
      /loopback_required/,
    );
  } finally {
    await center.close();
  }
});
