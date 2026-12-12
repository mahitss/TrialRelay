import { writeFileSync, writeSync } from "node:fs";

import { backupSqliteDatabase } from "@trialrelay/infrastructure";

interface Request {
  readonly source: string;
  readonly destination: string;
  readonly readyFile: string;
}

const request = JSON.parse(process.argv[2] ?? "{}") as Request;
const started = new Promise<void>((resolve) => {
  process.stdin.once("data", () => {
    resolve();
  });
});
writeFileSync(request.readyFile, "ready");
await started;
writeFileSync(`${request.readyFile}.started`, "started");
const result = await backupSqliteDatabase(request.source, request.destination);
writeFileSync(`${request.readyFile}.done`, JSON.stringify(result));
writeSync(1, `${JSON.stringify(result)}\n`);
process.exit(0);
