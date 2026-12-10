import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { DEMO_MODE } from "../apps/command-center/src/http-boundary.ts";
import { startCommandCenter } from "../apps/command-center/src/server.ts";

const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-measure-"));
const center = await startCommandCenter({
  mode: DEMO_MODE,
  dataFile: path.join(directory, "synthetic-demo.json"),
});
const origin = `http://127.0.0.1:${String(center.port)}`;
const opened = await fetch(`${origin}/api/demo/session`, {
  method: "POST",
  headers: { "content-type": "application/json", origin },
  body: JSON.stringify({ fixture: "operator" }),
});
const body = (await opened.json()) as { csrfToken: string };
const cookie = opened.headers.get("set-cookie")?.split(";")[0] ?? "";
const samples = 40;
const startedBytes = process.memoryUsage().heapUsed;
const durations: number[] = [];
let rejected = 0;
await Promise.all(
  Array.from({ length: samples }, async () => {
    const start = performance.now();
    const response = await fetch(`${origin}/api/portfolio`, {
      headers: { cookie, origin, "x-csrf-token": body.csrfToken },
    });
    durations.push(performance.now() - start);
    if (!response.ok) {
      rejected += 1;
    }
  }),
);
durations.sort((left, right) => left - right);
const p50 = durations[Math.floor(samples * 0.5)] ?? 0;
const p95 = durations[Math.floor(samples * 0.95)] ?? 0;
process.stdout.write(
  `${JSON.stringify({
    runtime: process.version,
    platform: process.platform,
    samples,
    succeeded: samples - rejected,
    rejected,
    p50Ms: Number(p50.toFixed(2)),
    p95Ms: Number(p95.toFixed(2)),
    heapDeltaBytes: process.memoryUsage().heapUsed - startedBytes,
  })}\n`,
);
await center.close();
