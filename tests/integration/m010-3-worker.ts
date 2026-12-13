import { writeFileSync, writeSync } from "node:fs";

import type { Permission } from "@trialrelay/domain";
import { createLocalTestExecutionContext, OperationalService } from "@trialrelay/application";
import { openSqliteDatabase } from "@trialrelay/infrastructure";
import { DatabaseSync } from "node:sqlite";

interface Counts {
  readonly studies: number;
  readonly sites: number;
  readonly audits: number;
  readonly idempotency: number;
  readonly accepted: number;
  readonly rejected: number;
  readonly activations: number;
}

interface CommandBody {
  readonly code?: string;
  readonly studyId?: string;
  readonly siteId?: string;
  readonly amendmentId?: string;
  readonly evidenceId?: string;
  readonly expectedVersion?: number;
  readonly expectedSiteVersion?: number;
  readonly reasonCode?: string;
  readonly idempotencyKey?: string;
}

interface WorkerRequest {
  readonly mode: "snapshot" | "fresh" | "command" | "hold";
  readonly file: string;
  readonly readyFile: string;
  readonly resultFile: string;
  readonly tenantId?: string;
  readonly hold?: { readonly id: string; readonly tenantId: string; readonly code: string };
  readonly command?: {
    readonly operation: "create" | "register" | "accept" | "reject" | "activate";
    readonly actorId: string;
    readonly tenantId: string;
    readonly siteId: string | null;
    readonly permissions: readonly Permission[];
    readonly body: CommandBody;
  };
}

const request = JSON.parse(process.argv[2] ?? "{}") as WorkerRequest;
const release = new Promise<void>((resolve) => {
  process.stdin.once("data", () => {
    resolve();
  });
});

try {
  if (request.mode === "snapshot") {
    await snapshot();
  } else if (request.mode === "fresh") {
    fresh();
  } else if (request.mode === "hold") {
    await hold();
  } else {
    await command();
  }
} catch (error) {
  const message = error instanceof Error ? error.message : "worker failed";
  const busy = message.includes("database is locked") || message.includes("SQLITE_BUSY");
  const body = JSON.stringify({
    outcome: busy ? "busy" : "error",
    code: message,
    hasValue: false,
    actorId: request.command?.actorId ?? "",
    pid: process.pid,
  });
  writeFileSync(request.resultFile, body);
  writeSync(1, `${body}\n`);
  process.exit(busy ? 0 : 1);
}

async function snapshot(): Promise<void> {
  const db = openRead(request.file);
  db.exec("BEGIN");
  const first = counts(db);
  writeFileSync(request.readyFile, JSON.stringify(first));
  await release;
  const second = counts(db);
  db.exec("COMMIT");
  db.close();
  finish({ first, second, pid: process.pid });
}

function fresh(): void {
  const db = openRead(request.file);
  const first = counts(db);
  db.close();
  finish({ first, second: first, pid: process.pid });
}

async function hold(): Promise<void> {
  const planted = request.hold;
  if (planted === undefined) {
    throw new Error("missing hold");
  }
  const db = openRead(request.file);
  db.exec("BEGIN IMMEDIATE");
  db.prepare(
    `INSERT INTO studies (id, tenant_id, code, status, version, created_by)
     VALUES (?, ?, ?, 'active', 1, 'actr_operator01')`,
  ).run(planted.id, planted.tenantId, planted.code);
  writeFileSync(request.readyFile, "holding");
  await release;
  db.exec("ROLLBACK");
  db.close();
  finish({ outcome: "rolled_back", pid: process.pid });
}

async function command(): Promise<void> {
  const spec = request.command;
  if (spec === undefined) {
    throw new Error("missing command");
  }
  writeFileSync(request.readyFile, spec.actorId);
  await release;
  const database = openSqliteDatabase(request.file);
  let body: unknown;
  try {
    const service = new OperationalService(database);
    const ctx = createLocalTestExecutionContext({
      actorId: spec.actorId,
      actorType: "human",
      tenantId: spec.tenantId,
      siteId: spec.siteId,
      permissions: spec.permissions,
      correlationId: "cor_m0103worker",
    });
    const key = spec.body.idempotencyKey ?? "";
    const result = await dispatch(service, spec.operation, ctx, spec.body, key);
    body = {
      outcome: result.outcome,
      code: "code" in result ? result.code : null,
      hasValue: result.outcome === "applied" || result.outcome === "duplicate",
      actorId: spec.actorId,
      pid: process.pid,
    };
  } finally {
    database.close();
  }
  finish(body);
}

function dispatch(
  service: OperationalService,
  operation: "create" | "register" | "accept" | "reject" | "activate",
  ctx: ReturnType<typeof createLocalTestExecutionContext>,
  body: CommandBody,
  key: string,
) {
  if (operation === "accept") {
    return service.acceptEvidence(ctx, {
      evidenceId: body.evidenceId ?? "",
      expectedVersion: body.expectedVersion ?? 0,
      idempotencyKey: key,
    });
  }
  if (operation === "reject") {
    return service.rejectEvidence(ctx, {
      evidenceId: body.evidenceId ?? "",
      expectedVersion: body.expectedVersion ?? 0,
      reasonCode: body.reasonCode ?? "not-ready",
      idempotencyKey: key,
    });
  }
  if (operation === "activate") {
    return service.activateSite(ctx, {
      siteId: body.siteId ?? "",
      amendmentId: body.amendmentId ?? "",
      expectedSiteVersion: body.expectedSiteVersion ?? 0,
      reasonCode: body.reasonCode ?? "site-ready",
      idempotencyKey: key,
    });
  }
  if (operation === "register") {
    return service.registerSite(ctx, {
      studyId: body.studyId ?? "",
      code: body.code ?? "",
      idempotencyKey: key,
    });
  }
  return service.createStudy(ctx, { code: body.code ?? "", idempotencyKey: key });
}

function openRead(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA journal_mode = WAL");
  return db;
}

function counts(db: DatabaseSync): Counts {
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM studies) AS studies,
         (SELECT COUNT(*) FROM sites) AS sites,
         (SELECT COUNT(*) FROM audits) AS audits,
         (SELECT COUNT(*) FROM idempotency) AS idempotency,
         (SELECT COUNT(*) FROM evidence WHERE state = 'accepted') AS accepted,
         (SELECT COUNT(*) FROM evidence WHERE state = 'rejected') AS rejected,
         (SELECT COUNT(*) FROM activations) AS activations`,
    )
    .get() as Record<string, number | bigint>;
  return {
    studies: numberValue(row["studies"]),
    sites: numberValue(row["sites"]),
    audits: numberValue(row["audits"]),
    idempotency: numberValue(row["idempotency"]),
    accepted: numberValue(row["accepted"]),
    rejected: numberValue(row["rejected"]),
    activations: numberValue(row["activations"]),
  };
}

function numberValue(value: number | bigint | undefined): number {
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "number") {
    return value;
  }
  throw new Error("missing count");
}

function finish(body: unknown): void {
  const text = JSON.stringify(body);
  writeFileSync(request.resultFile, text);
  writeSync(1, `${text}\n`);
  process.exit(0);
}
