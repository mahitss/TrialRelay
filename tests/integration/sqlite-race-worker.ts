import type { Permission } from "@trialrelay/domain";
import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import { openSqliteDatabase } from "@trialrelay/infrastructure";
import { DatabaseSync } from "node:sqlite";

interface WorkerRequest {
  readonly file: string;
  readonly operation: "accept" | "activate" | "register" | "create" | "hold" | "crash-open";
  readonly actorId: string;
  readonly tenantId: string;
  readonly siteId: string | null;
  readonly permissions: readonly Permission[];
  readonly body: {
    readonly code?: string;
    readonly studyId?: string;
    readonly siteId?: string;
    readonly amendmentId?: string;
    readonly evidenceId?: string;
    readonly expectedVersion?: number;
    readonly expectedSiteVersion?: number;
    readonly reasonCode?: string;
    readonly idempotencyKey?: string;
  };
}

const request = JSON.parse(process.argv[2] ?? "{}") as WorkerRequest;

if (request.operation === "hold") {
  const db = new DatabaseSync(request.file);
  db.exec("PRAGMA busy_timeout = 200");
  db.exec("BEGIN IMMEDIATE");
  await new Promise<void>((resolve) => {
    setTimeout(() => {
      resolve();
    }, 400);
  });
  db.exec("ROLLBACK");
  db.close();
  process.stdout.write(JSON.stringify({ outcome: "released", code: null, hasValue: false }));
} else if (request.operation === "crash-open") {
  const db = new DatabaseSync(request.file);
  db.exec("BEGIN IMMEDIATE");
  db.prepare(
    `INSERT INTO studies (id, tenant_id, code, status, version, created_by)
     VALUES ('stdy_crashopen01', 'tnt_m007tenant01', 'crash-open', 'active', 1, 'actr_operator01')`,
  ).run();
  process.exit(1);
} else {
  const database = openSqliteDatabase(request.file);
  const service = new OperationalService(database);
  const result = await dispatch(service, request);
  database.close();
  process.stdout.write(
    JSON.stringify({
      outcome: result.outcome,
      code: "code" in result ? result.code : null,
      hasValue: result.outcome === "applied" || result.outcome === "duplicate",
    }),
  );
}

function dispatch(service: OperationalService, request: WorkerRequest) {
  const ctx = createLocalTestExecutionContext({
    actorId: request.actorId,
    actorType: "human",
    tenantId: request.tenantId,
    siteId: request.siteId,
    permissions: request.permissions,
    correlationId: "cor_m007worker1",
  });
  const key = request.body.idempotencyKey ?? "";
  if (request.operation === "accept") {
    return service.acceptEvidence(ctx, {
      evidenceId: request.body.evidenceId ?? "",
      expectedVersion: request.body.expectedVersion ?? 0,
      idempotencyKey: key,
    });
  }
  if (request.operation === "activate") {
    return service.activateSite(ctx, {
      siteId: request.body.siteId ?? "",
      amendmentId: request.body.amendmentId ?? "",
      expectedSiteVersion: request.body.expectedSiteVersion ?? 0,
      reasonCode: request.body.reasonCode ?? "site-ready",
      idempotencyKey: key,
    });
  }
  if (request.operation === "register") {
    return service.registerSite(ctx, {
      studyId: request.body.studyId ?? "",
      code: request.body.code ?? "",
      idempotencyKey: key,
    });
  }
  return service.createStudy(ctx, { code: request.body.code ?? "", idempotencyKey: key });
}
