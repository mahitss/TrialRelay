import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  systemClock,
  OperationalService,
  type CommandOutcome,
  type TrustedExecutionContext,
} from "@trialrelay/application";
import {
  openJsonDatabase,
  openMemoryDatabase,
  PersistenceCommittedError,
  type FileStore,
  type TransactionalDatabase,
} from "@trialrelay/infrastructure";

import { assertDedicatedDemoFile } from "./demo-path.ts";
import { DemoContextProvider } from "./demo-context.ts";
import { demoFixtureNames, type DemoFixture } from "./demo-identity.ts";
import {
  cookieValue,
  csrfMatches,
  DemoSessionStore,
  sessionCookie,
  SESSION_COOKIE,
  type DemoClock,
} from "./demo-session.ts";
import {
  applySecurityHeaders,
  classifyThrown,
  DEMO_MODE,
  duplicateHeader,
  headerList,
  jsonMediaType,
  LIMITS,
  outcomeStatus,
  publicError,
  PublicError,
  readJsonBody,
  sameOrigin,
  type DiagnosticSink,
} from "./http-boundary.ts";
import { seedSyntheticDemo, type DemoSites } from "./seed.ts";

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../public");
const staticFiles = new Set(["/index.html", "/app.js", "/styles.css"]);

export interface CommandCenter {
  readonly port: number;
  readonly database: TransactionalDatabase;
  readonly headerTimeoutMs: number;
  readonly requestTimeoutMs: number;
  close(): Promise<void>;
  forceStop(): Promise<void>;
}

export async function startCommandCenter(options: {
  mode: string;
  dataFile: string;
  host?: string;
  port?: number;
  fileStore?: FileStore;
  clock?: DemoClock;
  diagnostics?: DiagnosticSink;
  headerTimeoutMs?: number;
  requestTimeoutMs?: number;
  fault?: () => void;
}): Promise<CommandCenter> {
  const host = options.host ?? "127.0.0.1";
  if (options.mode !== DEMO_MODE) {
    throw new Error("demo_mode_required");
  }
  if (host !== "127.0.0.1") {
    throw new Error("loopback_required");
  }
  assertDedicatedDemoFile(options.dataFile);
  const sites: DemoSites = { north: null, south: null, studyId: null, amendmentId: null };
  const database = openJsonDatabase(options.dataFile, options.fileStore);
  const service = new OperationalService(database, systemClock);
  await seedSyntheticDemo(service, sites);
  const sessions = new DemoSessionStore(options.clock ?? { now: () => Date.now() });
  const identities = new DemoContextProvider(options.mode);
  const diagnostics = options.diagnostics ?? { record() {} };
  let writesBlocked = false;

  const server = createServer((request, response) => {
    void handle(request, response);
  });
  server.maxHeadersCount = LIMITS.maxHeaders;
  server.headersTimeout = options.headerTimeoutMs ?? LIMITS.headerTimeoutMs;
  server.requestTimeout = options.requestTimeoutMs ?? LIMITS.requestTimeoutMs;
  await new Promise<void>((resolve) => {
    server.listen(options.port ?? 0, host, () => {
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const correlationId = `cor_${randomBytes(8).toString("hex")}`;
    const route = `${request.method ?? "GET"} ${request.url ?? "/"}`;
    try {
      options.fault?.();
      if ((request.url ?? "").length > LIMITS.maxUrlLength) {
        throw publicError(414, "validation_failed", "url_length");
      }
      const url = new URL(request.url ?? "/", `http://127.0.0.1:${String(port)}`);
      if (request.method === "GET" && !url.pathname.startsWith("/api/")) {
        const served = sendFile(
          response,
          url.pathname === "/" ? "/index.html" : url.pathname,
          correlationId,
        );
        diagnostics.record({
          route,
          outcome: served ? "applied" : "not_found",
          category: "static",
          correlationId,
        });
        return;
      }
      const method = request.method ?? "GET";
      if (!knownPath(url.pathname)) {
        throw publicError(404, "not_found");
      }
      if (!allowedMethod(method, url.pathname)) {
        response.setHeader("Allow", allowHeader(url.pathname));
        throw publicError(405, "method_not_allowed");
      }
      if (method !== "GET" && !sameOrigin(request, port)) {
        throw publicError(403, "csrf_failed", "origin");
      }
      const sessionId = readSessionId(request);
      if (method === "POST" && url.pathname === "/api/demo/session") {
        await switchFixture(request, response, sessionId, correlationId);
        return;
      }
      if (sessionId.duplicate || sessionId.id === null) {
        throw publicError(
          401,
          "session_invalid",
          sessionId.duplicate ? "duplicate_cookie" : "session",
        );
      }
      const session = sessions.read(sessionId.id);
      if (session === "invalid") {
        throw publicError(401, "session_invalid");
      }
      if (session === "expired") {
        throw publicError(401, "session_expired");
      }
      const ctx = identities.resolve(session.fixture, sites);
      if (ctx === null) {
        throw publicError(403, "permission_denied");
      }
      if (method === "GET" && url.pathname === "/api/session") {
        sendJson(response, 200, sessionView(session, sites, identities), correlationId);
        diagnostics.record({ route, outcome: "applied", category: "session", correlationId });
        return;
      }
      if (method !== "GET") {
        const proof = headerList(request, "x-csrf-token");
        if (
          proof.duplicate ||
          proof.value === undefined ||
          !csrfMatches(session.csrfToken, proof.value)
        ) {
          throw publicError(403, "csrf_failed");
        }
        if (!jsonMediaType(request)) {
          throw publicError(415, "unsupported_media_type");
        }
      }
      if (writesBlocked && method !== "GET") {
        throw publicError(503, "recovery_required");
      }
      const body =
        method === "GET"
          ? { kind: "empty" as const }
          : await readJsonBody(request, LIMITS.maxBodyBytes);
      if (body.kind === "too_large") {
        throw publicError(413, "payload_too_large");
      }
      if (body.kind === "invalid") {
        throw publicError(400, "validation_failed");
      }
      if (body.kind === "disconnected") {
        diagnostics.record({ route, outcome: "disconnected", category: "client", correlationId });
        return;
      }
      if (method === "POST" && url.pathname === "/api/demo/reset") {
        if (session.fixture !== "operator") {
          throw publicError(403, "permission_denied");
        }
        const record = body.kind === "json" ? body.value : {};
        if (Object.keys(record).length > 0) {
          throw publicError(400, "validation_failed");
        }
        let reset: "clean" | "cleanup_failed";
        try {
          reset = await resetDemo(database, sites, options.dataFile);
        } catch (error) {
          if (error instanceof Error && error.message === "demo_path_rejected") {
            throw publicError(400, "validation_failed", "demo_path");
          }
          throw error;
        }
        sessions.invalidateAll();
        sendJson(
          response,
          200,
          { reset: true, synthetic: true, committed: true, cleanup: reset },
          correlationId,
          sessionCookie("cleared", true),
        );
        diagnostics.record({ route, outcome: "applied", category: "reset", correlationId });
        return;
      }
      const payload = body.kind === "json" ? body.value : {};
      const outcome = await routeCommand(service, ctx, method, url, payload);
      const mapped = outcomeStatus(outcome);
      sendJson(response, mapped.status, mapped.body, correlationId);
      diagnostics.record({
        route,
        outcome: mapped.category,
        category: mapped.category,
        correlationId,
      });
    } catch (error) {
      const classified = classifyThrown(error);
      if (classified.code === "recovery_required" && !(error instanceof PublicError)) {
        writesBlocked = true;
      }
      if (!response.headersSent && !response.writableEnded) {
        sendJson(
          response,
          classified.status,
          { error: { code: classified.code, message: safeMessage(classified.code) } },
          correlationId,
        );
      }
      diagnostics.record({
        route,
        outcome: classified.code,
        category: classified.category,
        correlationId,
      });
    }
  }

  return {
    port,
    database,
    headerTimeoutMs: server.headersTimeout,
    requestTimeoutMs: server.requestTimeout,
    close() {
      sessions.invalidateAll();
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
    forceStop() {
      sessions.invalidateAll();
      server.closeAllConnections();
      return new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };

  async function switchFixture(
    request: IncomingMessage,
    response: ServerResponse,
    sessionId: { readonly id: string | null; readonly duplicate: boolean },
    correlationId: string,
  ): Promise<void> {
    if (!jsonMediaType(request)) {
      throw publicError(415, "unsupported_media_type");
    }
    const body = await readJsonBody(request, LIMITS.maxBodyBytes);
    if (body.kind === "too_large") {
      throw publicError(413, "payload_too_large");
    }
    if (body.kind === "disconnected") {
      return;
    }
    if (body.kind !== "json" || Object.keys(body.value).some((key) => key !== "fixture")) {
      throw publicError(400, "validation_failed");
    }
    const fixture = body.value["fixture"];
    if (typeof fixture !== "string" || !demoFixtureNames.includes(fixture as DemoFixture)) {
      throw publicError(403, "permission_denied");
    }
    if (!sessionId.duplicate && sessionId.id !== null) {
      const current = sessions.read(sessionId.id);
      if (typeof current === "object") {
        const proof = headerList(request, "x-csrf-token");
        if (
          proof.duplicate ||
          proof.value === undefined ||
          !csrfMatches(current.csrfToken, proof.value)
        ) {
          throw publicError(403, "csrf_failed");
        }
      }
    }
    if (sessionId.id !== null) {
      sessions.invalidate(sessionId.id);
    }
    const issued = sessions.create(fixture as DemoFixture);
    const view = identities.resolve(issued.fixture, sites);
    sendJson(
      response,
      200,
      {
        mode: "synthetic_demo",
        authenticated: false,
        banner: "LOCAL SYNTHETIC DEMO — NOT AUTHENTICATED",
        fixture: issued.fixture,
        actorType: view?.actorType ?? "human",
        tenantId: view?.tenantId,
        siteId: view?.siteId ?? null,
        studyId: sites.studyId,
        amendmentId: sites.amendmentId,
        fixtures: demoFixtureNames,
        csrfToken: issued.csrfToken,
        idleExpiresAt: issued.idleExpiresAt,
        absoluteExpiresAt: issued.absoluteExpiresAt,
      },
      correlationId,
      sessionCookie(issued.id),
    );
    diagnostics.record({
      route: "POST /api/demo/session",
      outcome: "applied",
      category: "session",
      correlationId,
    });
  }
}

async function resetDemo(
  database: TransactionalDatabase,
  sites: DemoSites,
  dataFile: string,
): Promise<"clean" | "cleanup_failed"> {
  assertDedicatedDemoFile(dataFile);
  const scratchSites: DemoSites = { north: null, south: null, studyId: null, amendmentId: null };
  const scratch = openMemoryDatabase();
  await seedSyntheticDemo(new OperationalService(scratch, systemClock), scratchSites);
  try {
    await database.replaceAll(scratch.exportState());
  } catch (error) {
    if (error instanceof PersistenceCommittedError) {
      assignSites(sites, scratchSites);
      return "cleanup_failed";
    }
    throw error;
  }
  assignSites(sites, scratchSites);
  return "clean";
}

function assignSites(target: DemoSites, source: DemoSites): void {
  target.north = source.north;
  target.south = source.south;
  target.studyId = source.studyId;
  target.amendmentId = source.amendmentId;
}

function sessionView(
  session: {
    fixture: DemoFixture;
    csrfToken: string;
    idleExpiresAt: string;
    absoluteExpiresAt: string;
  },
  sites: DemoSites,
  identities: DemoContextProvider,
): Record<string, unknown> {
  const view = identities.resolve(session.fixture, sites);
  return {
    mode: "synthetic_demo",
    authenticated: false,
    banner: "LOCAL SYNTHETIC DEMO — NOT AUTHENTICATED",
    fixture: session.fixture,
    actorType: view?.actorType ?? "human",
    tenantId: view?.tenantId,
    siteId: view?.siteId ?? null,
    studyId: sites.studyId,
    amendmentId: sites.amendmentId,
    fixtures: demoFixtureNames,
    csrfToken: session.csrfToken,
    idleExpiresAt: session.idleExpiresAt,
    absoluteExpiresAt: session.absoluteExpiresAt,
  };
}

function readSessionId(request: IncomingMessage): {
  readonly id: string | null;
  readonly duplicate: boolean;
} {
  if (duplicateHeader(request, "cookie") || Array.isArray(request.headers.cookie)) {
    return { id: null, duplicate: true };
  }
  const parsed = cookieValue(request.headers.cookie, SESSION_COOKIE);
  if (parsed.duplicate) {
    return { id: null, duplicate: true };
  }
  return { id: parsed.value, duplicate: false };
}

async function routeCommand(
  service: OperationalService,
  ctx: TrustedExecutionContext,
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

function knownPath(pathname: string): boolean {
  return (
    pathname === "/api/session" ||
    pathname === "/api/demo/session" ||
    pathname === "/api/demo/reset" ||
    pathname === "/api/portfolio" ||
    pathname === "/api/study" ||
    pathname === "/api/audit" ||
    pathname === "/api/site" ||
    pathname === "/api/evidence/submit" ||
    pathname === "/api/evidence/accept" ||
    pathname === "/api/evidence/reject" ||
    pathname === "/api/readiness" ||
    pathname === "/api/activation"
  );
}

function allowedMethod(method: string, pathname: string): boolean {
  if (pathname === "/api/demo/session" || pathname === "/api/demo/reset") {
    return method === "POST";
  }
  if (
    pathname === "/api/evidence/submit" ||
    pathname === "/api/evidence/accept" ||
    pathname === "/api/evidence/reject" ||
    pathname === "/api/readiness" ||
    pathname === "/api/activation"
  ) {
    return method === "POST";
  }
  return method === "GET";
}

function allowHeader(pathname: string): string {
  return allowedMethod("POST", pathname) ? "POST" : "GET";
}

function safeMessage(code: string): string {
  if (code === "payload_too_large") {
    return "The request body exceeds the local limit.";
  }
  if (code === "unsupported_media_type") {
    return "The request content type is not supported.";
  }
  if (code === "method_not_allowed") {
    return "That method is not allowed.";
  }
  if (code === "csrf_failed") {
    return "The request failed the local origin check.";
  }
  if (code === "session_expired") {
    return "The synthetic demo session expired.";
  }
  if (code === "session_invalid") {
    return "The synthetic demo session is missing or unknown.";
  }
  if (code === "internal_error") {
    return "The operation could not be completed.";
  }
  if (code === "permission_denied") {
    return "The demo fixture cannot perform that action.";
  }
  if (code === "not_found") {
    return "Not found.";
  }
  if (code === "recovery_required") {
    return "The local store needs recovery and was not replaced.";
  }
  if (code === "persistence_failure") {
    return "The operation could not be completed.";
  }
  return "The request was rejected.";
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  correlationId: string,
  cookie?: string,
): void {
  applySecurityHeaders(response, false);
  response.setHeader("X-Correlation-Id", correlationId);
  response.setHeader("content-type", "application/json; charset=utf-8");
  if (cookie !== undefined) {
    response.setHeader("Set-Cookie", cookie);
  }
  const record =
    typeof body === "object" && body !== null ? { ...body, correlationId } : { correlationId };
  response.writeHead(status);
  response.end(JSON.stringify(record));
}

function sendFile(response: ServerResponse, pathname: string, correlationId: string): boolean {
  applySecurityHeaders(response, true);
  response.setHeader("X-Correlation-Id", correlationId);
  if (!staticFiles.has(pathname)) {
    sendJson(response, 404, { error: { code: "not_found", message: "Not found." } }, correlationId);
    return false;
  }
  const file = path.join(publicDir, pathname.slice(1));
  const type = pathname.endsWith(".css")
    ? "text/css"
    : pathname.endsWith(".js")
      ? "text/javascript"
      : "text/html";
  response.writeHead(200, { "content-type": `${type}; charset=utf-8` });
  response.end(readFileSync(file));
  return true;
}
