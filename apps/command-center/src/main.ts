import path from "node:path";

import { DEMO_MODE } from "./http-boundary.ts";
import { startCommandCenter } from "./server.ts";

if (process.env["TRIALRELAY_DEMO"] !== "local") {
  process.stderr.write("demo_mode_required\n");
  process.exit(1);
}

const dataFile =
  process.env["TRIALRELAY_DEMO_FILE"] ?? path.join(process.cwd(), ".data", "synthetic-demo.json");
const center = await startCommandCenter({
  mode: DEMO_MODE,
  dataFile,
  port: 4317,
});
process.stdout.write(
  `TrialRelay synthetic command center http://127.0.0.1:${String(center.port)}\n`,
);
