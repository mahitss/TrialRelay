import { openSqliteDatabase, type MigrationExit } from "@trialrelay/infrastructure";

interface Request {
  readonly file: string;
  readonly exitMigrationAt: MigrationExit;
}

const request = JSON.parse(process.argv[2] ?? "{}") as Request;
openSqliteDatabase(request.file, { exitMigrationAt: request.exitMigrationAt });
process.stdout.write("completed\n");
