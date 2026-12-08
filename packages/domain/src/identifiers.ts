import { err, ok, type Result } from "./result.ts";

/**
 * Opaque operational identifiers.
 * The body is a lowercase token. Identifiers must not encode names,
 * contact details, medical record numbers, or other participant data.
 */
export const identifierPrefixes = {
  tenant: "tnt",
  study: "stdy",
  site: "site",
  protocol: "ptcl",
  amendment: "amnd",
} as const;

export type IdentifierKind = keyof typeof identifierPrefixes;

const BODY_PATTERN = /^[a-z0-9]{12,32}$/;

/** Shared token grammar. Audit, authorization, and persistence must use this, not a copy. */
export const SYNTHETIC_TOKEN = /^[a-z][a-z0-9_:-]{7,63}$/;
export const IDEMPOTENCY_KEY = /^[a-z0-9][a-z0-9_:-]{7,63}$/;
export const OPERATIONAL_CODE = /^[a-z][a-z0-9_-]{1,63}$/;

export const recordIdPrefixes = ["plan", "task", "evdn", "actv", "evt", "cmd"] as const;
export type RecordIdPrefix = (typeof recordIdPrefixes)[number];

export function isSyntheticToken(value: unknown): value is string {
  return typeof value === "string" && SYNTHETIC_TOKEN.test(value);
}

export function isIdempotencyKey(value: unknown): value is string {
  return typeof value === "string" && IDEMPOTENCY_KEY.test(value);
}

export function isOperationalCode(value: unknown): value is string {
  return typeof value === "string" && OPERATIONAL_CODE.test(value);
}

export function parseRecordId(prefix: RecordIdPrefix, input: unknown): Result<string> {
  return parsePrefixed(prefix, `${prefix} record`, input);
}

declare const tenantIdBrand: unique symbol;
declare const studyIdBrand: unique symbol;
declare const siteIdBrand: unique symbol;
declare const protocolIdBrand: unique symbol;
declare const amendmentIdBrand: unique symbol;

export type TenantId = string & { readonly [tenantIdBrand]: "TenantId" };
export type StudyId = string & { readonly [studyIdBrand]: "StudyId" };
export type SiteId = string & { readonly [siteIdBrand]: "SiteId" };
export type ProtocolId = string & { readonly [protocolIdBrand]: "ProtocolId" };
export type AmendmentId = string & { readonly [amendmentIdBrand]: "AmendmentId" };

export type IdentifierFor<K extends IdentifierKind> = K extends "tenant"
  ? TenantId
  : K extends "study"
    ? StudyId
    : K extends "site"
      ? SiteId
      : K extends "protocol"
        ? ProtocolId
        : AmendmentId;

export function parseIdentifier<K extends IdentifierKind>(
  kind: K,
  input: unknown,
): Result<IdentifierFor<K>> {
  const parsed = parsePrefixed(identifierPrefixes[kind], kind, input);
  if (!parsed.ok) {
    return parsed;
  }
  return ok(parsed.value as IdentifierFor<K>);
}

function parsePrefixed(prefix: string, label: string, input: unknown): Result<string> {
  if (typeof input !== "string") {
    return err("invalid_identifier", "Identifier must be a string.");
  }
  const expectedStart = `${prefix}_`;
  if (!input.startsWith(expectedStart)) {
    return err(
      "invalid_identifier",
      `Expected a ${label} identifier starting with ${expectedStart}.`,
    );
  }
  const body = input.slice(expectedStart.length);
  if (!BODY_PATTERN.test(body)) {
    return err(
      "invalid_identifier",
      `${label} identifier body must be 12 to 32 lowercase letters or digits.`,
    );
  }
  return ok(input);
}

export function parseTenantId(input: unknown): Result<TenantId> {
  return parseIdentifier("tenant", input);
}

export function parseStudyId(input: unknown): Result<StudyId> {
  return parseIdentifier("study", input);
}

export function parseSiteId(input: unknown): Result<SiteId> {
  return parseIdentifier("site", input);
}

export function parseProtocolId(input: unknown): Result<ProtocolId> {
  return parseIdentifier("protocol", input);
}

export function parseAmendmentId(input: unknown): Result<AmendmentId> {
  return parseIdentifier("amendment", input);
}

/**
 * Tenant isolation check. Re-parses both values so a raw string cannot skip validation.
 * This does not authenticate a caller. Server-side code must supply the tenant from
 * the trusted installation context, not from an unverified client field alone.
 */
export function assertSameTenant(left: unknown, right: unknown): Result<TenantId> {
  const parsedLeft = parseTenantId(left);
  if (!parsedLeft.ok) {
    return parsedLeft;
  }

  const parsedRight = parseTenantId(right);
  if (!parsedRight.ok) {
    return parsedRight;
  }

  if (parsedLeft.value !== parsedRight.value) {
    return err("tenant_mismatch", "Tenant identifiers do not match.");
  }

  return ok(parsedLeft.value);
}
