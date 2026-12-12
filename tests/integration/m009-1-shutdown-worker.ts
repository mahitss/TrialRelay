import { permissionsForRole } from "@trialrelay/domain";
import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import { openSqliteDatabase } from "@trialrelay/infrastructure";

interface WorkerRequest {
  readonly file: string;
  readonly operation: string;
}

const request = JSON.parse(process.argv[2] ?? "{}") as WorkerRequest;
if (request.operation !== "graceful") {
  throw new Error("unknown_operation");
}
const permissions = permissionsForRole("study_operator");
if (permissions === null) {
  throw new Error("missing role");
}
const database = openSqliteDatabase(request.file);
const created = await new OperationalService(database).createStudy(
  createLocalTestExecutionContext({
    actorId: "actr_operator01",
    actorType: "human",
    tenantId: "tnt_m0091tenant1",
    siteId: null,
    permissions,
    correlationId: "cor_m0091proc01",
  }),
  { code: "m0091-live", idempotencyKey: "idem_m0091proc01" },
);
const shutdown = await database.closeGracefully();
process.stdout.write(JSON.stringify({ study: created.outcome, shutdown: shutdown.outcome }));
