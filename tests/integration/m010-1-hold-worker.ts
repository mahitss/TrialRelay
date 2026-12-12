import { writeFileSync } from "node:fs";

import { DatabaseSync } from "node:sqlite";

interface Request {
  readonly file: string;
  readonly readyFile: string;
}

const request = JSON.parse(process.argv[2] ?? "{}") as Request;
const started = new Promise<void>((resolve) => {
  process.stdin.once("data", () => {
    resolve();
  });
});
const db = new DatabaseSync(request.file);
db.exec("BEGIN IMMEDIATE");
writeFileSync(request.readyFile, "ready");
await started;
db.exec("ROLLBACK");
db.close();
process.exit(0);
