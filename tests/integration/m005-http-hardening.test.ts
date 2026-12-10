import assert from "node:assert/strict";
import { connect, type Socket } from "node:net";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { DEMO_MODE } from "../../apps/command-center/src/http-boundary.ts";
import { startCommandCenter } from "../../apps/command-center/src/server.ts";
import { DemoClient, errorCode } from "./demo-client.ts";

function once(socket: Socket, event: "close"): Promise<void> {
  return new Promise((resolve) => {
    socket.once(event, () => {
      resolve();
    });
  });
}

test("http boundary rejects hostile requests and keeps state", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m005-http-"));
  const file = path.join(directory, "synthetic-demo.json");
  const events: { category: string; correlationId: string }[] = [];
  const center = await startCommandCenter({
    mode: DEMO_MODE,
    dataFile: file,
    diagnostics: {
      record(event) {
        events.push({ category: event.category, correlationId: event.correlationId });
      },
    },
    fault: () => {
      if (events.length === 0) {
        throw new Error("C:\\secret\\stack");
      }
    },
  });
  try {
    const broken = await fetch(`http://127.0.0.1:${String(center.port)}/api/portfolio`);
    const brokenText = await broken.text();
    assert.equal(broken.status, 500);
    assert.equal(brokenText.includes("secret"), false);
    assert.equal(brokenText.includes("stack"), false);
    assert.equal(events[0]?.category, "internal");

    const client = new DemoClient(center.port);
    await client.open("operator");
    const before = await client.call("/api/portfolio");
    assert.equal(before.status, 200);

    const oversized = await fetch(`http://127.0.0.1:${String(center.port)}/api/evidence/accept`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: client.origin(),
        cookie: client.cookie,
        "x-csrf-token": client.csrf,
      },
      body: JSON.stringify({ padding: "x".repeat(20_000) }),
    });
    const oversizedBody = (await oversized.json()) as Record<string, unknown>;
    assert.equal(oversized.status, 413);
    assert.equal(errorCode(oversizedBody), "payload_too_large");

    const textBody = await client.call(
      "/api/demo/reset",
      "POST",
      {},
      { "content-type": "text/plain" },
    );
    assert.equal(textBody.status, 415);
    const badJson = await fetch(`http://127.0.0.1:${String(center.port)}/api/demo/reset`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: client.origin(),
        cookie: client.cookie,
        "x-csrf-token": client.csrf,
      },
      body: "{",
    });
    assert.equal(
      ((await badJson.json()) as { error: { code: string } }).error.code,
      "validation_failed",
    );
    const arrayBody = await fetch(`http://127.0.0.1:${String(center.port)}/api/demo/reset`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: client.origin(),
        cookie: client.cookie,
        "x-csrf-token": client.csrf,
      },
      body: "[]",
    });
    assert.equal(arrayBody.status, 400);
    const identity = await client.call("/api/evidence/accept", "POST", {
      evidenceId: "evdn_000000000002",
      expectedVersion: 1,
      idempotencyKey: "idem_m005_ident1",
      actorId: "actr_spoof0001",
    });
    assert.equal(identity.status, 400);
    const unknownField = await client.call("/api/evidence/accept", "POST", {
      evidenceId: "evdn_000000000002",
      expectedVersion: 1,
      idempotencyKey: "idem_m005_extra1",
      note: "nope",
    });
    assert.equal(unknownField.status, 400);
    const traversal = await fetch(`http://127.0.0.1:${String(center.port)}/..%2fpackage.json`);
    assert.equal(traversal.status, 404);
    const encoded = await fetch(`http://127.0.0.1:${String(center.port)}/%2e%2e/package.json`);
    assert.equal(encoded.status, 404);
    const method = await client.call("/api/portfolio", "PUT");
    assert.equal(method.status, 405);
    assert.equal(errorCode(method.json), "method_not_allowed");
    const missingRoute = await client.call("/api/missing");
    assert.equal(missingRoute.status, 404);
    const longUrl = await fetch(`http://127.0.0.1:${String(center.port)}/${"a".repeat(2100)}`);
    assert.equal(longUrl.status, 414);
    const noCsrf = await client.raw(
      "/api/demo/reset",
      "POST",
      {},
      {
        cookie: client.cookie,
        origin: client.origin(),
      },
    );
    assert.equal(noCsrf.status, 403);
    assert.equal(errorCode(noCsrf.json), "csrf_failed");
    const wrongCsrf = await client.call(
      "/api/demo/reset",
      "POST",
      {},
      { "x-csrf-token": "wrong-token" },
    );
    assert.equal(wrongCsrf.status, 403);
    const evil = await client.raw(
      "/api/demo/reset",
      "POST",
      {},
      {
        origin: "https://evil.example",
        cookie: client.cookie,
        "x-csrf-token": client.csrf,
      },
    );
    assert.equal(evil.status, 403);

    const after = await client.call("/api/portfolio");
    assert.equal(after.status, 200);
    const study = (after.json["value"] as { studies: { siteCount: number }[] }).studies[0];
    assert.equal(study?.siteCount, 2);
    assert.equal(readFileSync(file, "utf8").includes("aurora-01"), true);
  } finally {
    await center.close();
  }
});

test("a client disconnect does not apply a command", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m005-disconnect-"));
  const file = path.join(directory, "synthetic-demo.json");
  const center = await startCommandCenter({ mode: DEMO_MODE, dataFile: file });
  try {
    const client = new DemoClient(center.port);
    await client.open("operator");
    const socket = connect(center.port, "127.0.0.1");
    await new Promise<void>((resolve) => {
      socket.once("connect", () => {
        resolve();
      });
    });
    socket.write(
      "POST /api/evidence/accept HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{",
    );
    socket.destroy();
    await once(socket, "close");
    const after = await client.call("/api/portfolio");
    assert.equal(after.status, 200);
  } finally {
    await center.close();
  }
});

test("duplicate content-type and header timeout are rejected", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m005-headers-"));
  const file = path.join(directory, "synthetic-demo.json");
  const center = await startCommandCenter({
    mode: DEMO_MODE,
    dataFile: file,
    headerTimeoutMs: 200,
    requestTimeoutMs: 200,
  });
  try {
    const client = new DemoClient(center.port);
    await client.open("operator");
    const duplicate = await new Promise<string>((resolve) => {
      const socket = connect(center.port, "127.0.0.1");
      let data = "";
      socket.on("data", (chunk: Buffer) => {
        data += chunk.toString("utf8");
        if (data.includes("\r\n")) {
          socket.destroy();
          resolve(data);
        }
      });
      socket.on("error", () => {
        resolve(data);
      });
      socket.setTimeout(1000, () => {
        socket.destroy();
        resolve(data.length === 0 ? "timeout" : data);
      });
      socket.on("connect", () => {
        socket.end(
          `POST /api/demo/reset HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: ${client.origin()}\r\nCookie: ${client.cookie}\r\nX-CSRF-Token: ${client.csrf}\r\nContent-Type: application/json\r\nContent-Type: text/plain\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}`,
        );
      });
    });
    assert.equal(duplicate.split("\r\n")[0], "HTTP/1.1 415 Unsupported Media Type");
    assert.equal(center.headerTimeoutMs, 200);
    assert.equal(center.requestTimeoutMs, 200);
    const idle = connect(center.port, "127.0.0.1");
    idle.on("connect", () => {
      idle.write("GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n");
      idle.destroy();
    });
    await once(idle, "close");
    const afterPartial = await client.call("/api/portfolio");
    assert.equal(afterPartial.status, 200);
  } finally {
    await center.close();
  }
});
