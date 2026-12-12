import { restoreSqliteDatabase, type SqliteExitAfter } from "@trialrelay/infrastructure";

interface Request {
  readonly backup: string;
  readonly destination: string;
  readonly exitAfter: SqliteExitAfter;
}

const request = JSON.parse(process.argv[2] ?? "{}") as Request;
await restoreSqliteDatabase(request.backup, request.destination, {
  exitAfter: request.exitAfter,
});
process.stdout.write("completed\n");
