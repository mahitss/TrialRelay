import assert from "node:assert/strict";
import test from "node:test";

import {
  authorizeTrustedCommand,
  createAuditEvent,
  permissionsForRole,
  type Permission,
  type TrustedCommandContext,
} from "@trialrelay/domain";

const tenantA = "tnt_ab12cd34ef56";
const siteA = "site_ab12cd34ef56";

function context(overrides: Partial<TrustedCommandContext> = {}): TrustedCommandContext {
  return {
    actorId: "actr_human0001",
    actorType: "human",
    tenantId: tenantA,
    siteId: siteA,
    permissions: ["site:read", "evidence:accept"],
    commandId: "cmd_accept0001",
    correlationId: "cor_request01",
    ...overrides,
  };
}

test("a site-scoped permission is denied when the target site is missing", () => {
  const decision = authorizeTrustedCommand(
    context({ siteId: null }),
    { tenantId: tenantA, siteId: null },
    "evidence:accept",
  );
  assert.equal(decision.ok, false);
  assert.equal(decision.error.code, "site_mismatch");
});

test("an unknown permission and an unknown role do not grant access", () => {
  const decision = authorizeTrustedCommand(
    context(),
    { tenantId: tenantA, siteId: siteA },
    "admin" as Permission,
  );
  assert.equal(decision.ok, false);
  assert.equal(decision.error.code, "insufficient_permission");
  assert.equal(permissionsForRole("administrator"), null);
});

test("a malformed command id is not reported as an actor failure", () => {
  const decision = authorizeTrustedCommand(
    context({ commandId: "not a command" }),
    { tenantId: tenantA, siteId: siteA },
    "evidence:accept",
  );
  assert.equal(decision.ok, false);
  assert.equal(decision.error.code, "invalid_command");
});

test("study read does not require a site", () => {
  const decision = authorizeTrustedCommand(
    context({
      siteId: null,
      permissions: permissionsForRole("study_reader") ?? [],
    }),
    { tenantId: tenantA, siteId: null },
    "study:read",
  );
  assert.equal(decision.ok, true);
  assert.equal(decision.value.decision, "policy_allowed");
});

test("audit events reject impossible timestamps and non-tenant identifiers", () => {
  const base = {
    eventId: "evt_audit00001",
    tenantId: tenantA,
    siteId: siteA,
    actorId: "actr_human0001",
    commandId: "cmd_accept0001",
    operation: "evidence_accept",
    targetEntity: "evidence_item",
    previousVersion: 1,
    resultingVersion: 2,
    outcome: "applied",
    reasonCode: "policy_allowed",
    timestamp: "2026-12-08T00:00:00Z",
  };
  assert.equal(createAuditEvent(base).ok, true);
  assert.equal(createAuditEvent({ ...base, timestamp: "2026-02-31T00:00:00Z" }).ok, false);
  assert.equal(createAuditEvent({ ...base, timestamp: "2026-13-01T00:00:00Z" }).ok, false);
  assert.equal(createAuditEvent({ ...base, tenantId: "tenant_not_real" }).ok, false);
  assert.equal(createAuditEvent({ ...base, siteId: "site_not_real" }).ok, false);
});
