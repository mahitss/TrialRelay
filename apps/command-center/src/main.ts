import path from "node:path";

import { startCommandCenter } from "./server.ts";

const demo = process.env["TRIALRELAY_DEMO"] === "local";
const dataFile =
  process.env["TRIALRELAY_DEMO_FILE"] ?? path.join(process.cwd(), ".data", "synthetic-demo.json");

const center = await startCommandCenter({ demo, dataFile, port: 4317 });
process.stdout.write(
  `TrialRelay synthetic command center http://127.0.0.1:${String(center.port)}\n`,
);
