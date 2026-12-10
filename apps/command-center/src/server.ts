import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { systemClock, OperationalService, type CommandOutcome } from "@trialrelay/application";
import { openJsonDatabase } from "@trialrelay/infrastructure";

import { demoFixtureNames, resolveDemoFixture, type DemoFixture } from "./demo-identity.ts";
import { seedSyntheticDemo, type DemoSites } from "./seed.ts";

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../public");
const forbiddenFields = ["actorId", "tenantId", "permissions", "actorType", "reviewedBy"];

export interface CommandCenter {
  readonly port: number;
  close(): Promise<void>;
}

interface AppState {
  service: () => OperationalService;
  replace: (next: OperationalService) => void;
  sites: DemoSites;
  dataFile: string;
}

export async function startCommandCenter(options: {
  demo: boolean;
  dataFile: string;
  port?: number;
}): Promise<CommandCenter> {
  if (!options.demo) {
    throw new Error("demo_mode_required");
  }
  const sites: DemoSites = { north: null, south: null, studyId: null, amendmentId: null };
  let service = openService(options.dataFile);
  await seedSyntheticDemo(service, sites);

  const server = createServer((request, response) => {
    void handle(request, response, {
      service: () => service,
      replace: (next) => {
        service = next;
      },
      sites,
      dataFile: options.dataFile,
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    port,
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    },
  };
}

function openService(dataFile: string): OperationalService {
  return new OperationalService(openJsonDatabase(dataFile), systemClock);
}

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
  app: AppState,
): Promise<void> {
  try {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method === "GET" && !url.pathname.startsWith("/api/")) {
      sendFile(response, url.pathname === "/" ? "/index.html" : url.pathname);
      return;
    }
    const fixtureName = request.headers["x-demo-fixture"];
    const fixture =
      typeof fixtureName === "string" && fixtureName.length > 0 ? fixtureName : "operator";
    if (!demoFixtureNames.includes(fixture as DemoFixture)) {
      sendJson(response, 403, {
        error: { code: "permission_denied", message: "Unknown demo fixture." },
      });
      return;
    }
    const ctx = resolveDemoFixture(fixture, app.sites);
    if (ctx === null) {
      sendJson(response, 403, {
        error: { code: "permission_denied", message: "Demo fixture is not available." },
      });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/session") {
      sendJson(response, 200, {
        mode: "synthetic_demo",
        fixture,
        actorType: ctx.actorType,
        tenantId: ctx.tenantId,
        siteId: ctx.siteId,
        studyId: app.sites.studyId,
        amendmentId: app.sites.amendmentId,
        fixtures: demoFixtureNames,
        notice:
          "Synthetic demo mode. The server selects the actor. This is not Forge authentication and not a clinical or regulatory decision.",
      });
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/demo/reset") {
      unlinkSync(app.dataFile);
      const next = openService(app.dataFile);
      app.replace(next);
      app.sites.north = null;
      app.sites.south = null;
      app.sites.studyId = null;
      app.sites.amendmentId = null;
      await seedSyntheticDemo(next, app.sites);
      sendJson(response, 200, { reset: true, synthetic: true });
      return;
    }
    const body = request.method === "GET" ? {} : await readBody(request);
    if (body === null) {
      sendJson(response, 400, {
        error: { code: "validation_failed", message: "Request JSON is not an object." },
      });
      return;
    }
    const outcome = await route(app.service(), ctx, request.method ?? "GET", url, body);
    sendOutcome(response, outcome);
  } catch {
    sendJson(response, 500, {
      error: { code: "persistence_failure", message: "The operation could not be completed." },
    });
  }
}

async function route(
  service: OperationalService,
  ctx: NonNullable<ReturnType<typeof resolveDemoFixture>>,
  method: string,
  url: URL,
  body: Record<string, unknown>,
): Promise<CommandOutcome<unknown>> {
  const pathname = url.pathname;
  if (method === "GET" && pathname === "/api/portfolio") {
    return service.describePortfolio(ctx);
  }
  if (method === "GET" && pathname === "/api/study") {
    return service.getStudyWorkspace(ctx, url.searchParams.get("studyId") ?? "");
  }
  if (method === "GET" && pathname === "/api/audit") {
    return service.getAuditHistory(ctx, 0, 100);
  }
  if (method === "GET" && pathname === "/api/site") {
    return service.getSiteExecution(
      ctx,
      url.searchParams.get("siteId") ?? "",
      url.searchParams.get("amendmentId") ?? "",
    );
  }
  if (method === "POST" && pathname === "/api/evidence/submit") {
    return service.submitEvidence(ctx, body);
  }
  if (method === "POST" && pathname === "/api/evidence/accept") {
    return service.acceptEvidence(ctx, body);
  }
  if (method === "POST" && pathname === "/api/evidence/reject") {
    return service.rejectEvidence(ctx, body);
  }
  if (method === "POST" && pathname === "/api/readiness") {
    const siteId = body["siteId"];
    const amendmentId = body["amendmentId"];
    return service.evaluateSiteReadiness(
      ctx,
      typeof siteId === "string" ? siteId : "",
      typeof amendmentId === "string" ? amendmentId : "",
    );
  }
  if (method === "POST" && pathname === "/api/activation") {
    return service.activateSite(ctx, body);
  }
  return { outcome: "denied", code: "not_found" };
}

function readBody(request: IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          resolve(null);
          return;
        }
        const record = parsed as Record<string, unknown>;
        if (forbiddenFields.some((field) => Object.hasOwn(record, field))) {
          resolve(null);
          return;
        }
        resolve(record);
      } catch {
        resolve(null);
      }
    });
    request.on("error", reject);
  });
}

function sendOutcome(response: ServerResponse, outcome: CommandOutcome<unknown>): void {
  if (outcome.outcome === "applied" || outcome.outcome === "duplicate") {
    sendJson(response, 200, outcome);
    return;
  }
  const code = "code" in outcome ? outcome.code : outcome.outcome;
  const mapped = mapCode(code);
  sendJson(response, mapped.status, { error: { code: mapped.code, message: mapped.message } });
}

function mapCode(code: string): { status: number; code: string; message: string } {
  if (code === "not_found") {
    return { status: 404, code, message: "The record was not found in this tenant." };
  }
  if (
    code === "insufficient_permission" ||
    code === "non_human_actor" ||
    code === "permission_denied"
  ) {
    return {
      status: 403,
      code: "permission_denied",
      message: "The demo fixture cannot perform that action.",
    };
  }
  if (code === "site_mismatch" || code === "tenant_mismatch") {
    return { status: 403, code, message: "The fixture is outside that tenant or site boundary." };
  }
  if (code === "idempotency_key_reused") {
    return {
      status: 409,
      code: "idempotency_conflict",
      message: "The idempotency key was reused.",
    };
  }
  if (code === "conflict") {
    return { status: 409, code: "version_conflict", message: "The expected version is stale." };
  }
  if (code === "not_ready") {
    return {
      status: 409,
      code: "readiness_blocked",
      message: "Activation is blocked until mandatory requirements are accepted.",
    };
  }
  if (code === "invalid_transition") {
    return { status: 409, code, message: "That evidence transition is not allowed." };
  }
  if (code === "recovery_required") {
    return { status: 503, code, message: "The local store needs recovery and was not replaced." };
  }
  if (code === "persistence_failure") {
    return { status: 500, code, message: "The operation could not be completed." };
  }
  return { status: 400, code: "validation_failed", message: "The request was rejected." };
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function sendFile(response: ServerResponse, pathname: string): void {
  const safe = pathname === "/app.js" || pathname === "/styles.css" || pathname === "/index.html";
  if (!safe) {
    sendJson(response, 404, { error: { code: "not_found", message: "Not found." } });
    return;
  }
  const file = path.join(publicDir, pathname.slice(1));
  const type = pathname.endsWith(".css")
    ? "text/css"
    : pathname.endsWith(".js")
      ? "text/javascript"
      : "text/html";
  response.writeHead(200, { "content-type": `${type}; charset=utf-8` });
  response.end(readFileSync(file));
}
