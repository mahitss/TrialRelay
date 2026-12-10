import type { IncomingMessage, ServerResponse } from "node:http";

import type { CommandOutcome } from "@trialrelay/application";

export const LIMITS = {
  maxBodyBytes: 16 * 1024,
  maxUrlLength: 2048,
  maxHeaders: 40,
  headerTimeoutMs: 5_000,
  requestTimeoutMs: 10_000,
} as const;

export const DEMO_MODE = "local-synthetic-demo";
export const DEMO_FILE_NAME = "synthetic-demo.json";

export interface DiagnosticEvent {
  readonly route: string;
  readonly outcome: string;
  readonly category: string;
  readonly correlationId: string;
}

export interface DiagnosticSink {
  record(event: DiagnosticEvent): void;
}

export class PublicError extends Error {
  readonly status: number;
  readonly code: string;
  readonly category: string;

  constructor(status: number, code: string, category: string) {
    super(code);
    this.status = status;
    this.code = code;
    this.category = category;
  }
}

export function publicError(status: number, code: string, category = code): PublicError {
  return new PublicError(status, code, category);
}

export function classifyThrown(error: unknown): PublicError {
  if (error instanceof PublicError) {
    return error;
  }
  if (error instanceof Error) {
    if (error.name === "PersistenceCommittedError") {
      return publicError(503, "recovery_required", "persistence");
    }
    if (
      error.message.startsWith("persistence_recovery:") ||
      error.message === "persistence_committed_cleanup_failed"
    ) {
      return publicError(503, "recovery_required", "persistence");
    }
    if (
      error.message.startsWith("persistence_") ||
      error.message.startsWith("invalid_operational_file")
    ) {
      return publicError(500, "persistence_failure", "persistence");
    }
  }
  return publicError(500, "internal_error", "internal");
}

export function applySecurityHeaders(response: ServerResponse, cache: boolean): void {
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Frame-Options", "DENY");
  if (!cache) {
    response.setHeader("Cache-Control", "no-store");
  }
}

export function sameOrigin(request: IncomingMessage, port: number): boolean {
  const origin = request.headers.origin;
  const fetchSite = request.headers["sec-fetch-site"];
  if (
    Array.isArray(origin) ||
    Array.isArray(fetchSite) ||
    duplicateHeader(request, "origin") ||
    duplicateHeader(request, "sec-fetch-site")
  ) {
    return false;
  }
  if (origin !== `http://127.0.0.1:${String(port)}`) {
    return false;
  }
  return fetchSite === undefined || fetchSite === "same-origin" || fetchSite === "none";
}

export type BodyResult =
  | { readonly kind: "empty" }
  | { readonly kind: "json"; readonly value: Record<string, unknown> }
  | { readonly kind: "too_large" }
  | { readonly kind: "invalid" }
  | { readonly kind: "disconnected" };

const identityFields = [
  "actorId",
  "tenantId",
  "permissions",
  "actorType",
  "reviewedBy",
  "reviewerId",
  "authorization",
  "role",
];

export function readJsonBody(request: IncomingMessage, limit: number): Promise<BodyResult> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (result: BodyResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(result);
    };
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        request.pause();
        finish({ kind: "too_large" });
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (chunks.length === 0) {
        finish({ kind: "empty" });
        return;
      }
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          finish({ kind: "invalid" });
          return;
        }
        const record = parsed as Record<string, unknown>;
        if (identityFields.some((field) => Object.hasOwn(record, field))) {
          finish({ kind: "invalid" });
          return;
        }
        finish({ kind: "json", value: record });
      } catch {
        finish({ kind: "invalid" });
      }
    });
    request.on("aborted", () => {
      finish({ kind: "disconnected" });
    });
    request.on("error", () => {
      finish({ kind: "disconnected" });
    });
  });
}

export function duplicateHeader(request: IncomingMessage, name: string): boolean {
  let count = 0;
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index]?.toLowerCase() === name) {
      count += 1;
    }
  }
  return count > 1;
}

export function jsonMediaType(request: IncomingMessage): boolean {
  if (duplicateHeader(request, "content-type")) {
    return false;
  }
  const header = request.headers["content-type"];
  if (Array.isArray(header) || header === undefined) {
    return false;
  }
  const mediaType = header.split(";")[0]?.trim() ?? "";
  return mediaType === "application/json" && !header.includes(",");
}

export function headerList(
  request: IncomingMessage,
  name: string,
):
  { readonly duplicate: true } | { readonly duplicate: false; readonly value: string | undefined } {
  const value = request.headers[name];
  if (duplicateHeader(request, name) || Array.isArray(value)) {
    return { duplicate: true };
  }
  return { duplicate: false, value };
}

export function outcomeStatus(outcome: CommandOutcome<unknown>): {
  status: number;
  body: Record<string, unknown>;
  category: string;
} {
  if (outcome.outcome === "applied" || outcome.outcome === "duplicate") {
    return { status: 200, body: { ...outcome }, category: outcome.outcome };
  }
  const code = "code" in outcome ? outcome.code : outcome.outcome;
  const mapped = mapCode(code);
  return {
    status: mapped.status,
    body: { error: { code: mapped.code, message: mapped.message } },
    category: mapped.code,
  };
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
