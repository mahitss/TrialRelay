import assert from "node:assert/strict";
import test from "node:test";

import {
  appendAuditEvent,
  authorizeTrustedCommand,
  createAuditEvent,
  decideVersionedEvidenceCommand,
  permissionsForRole,
  type TrustedCommandContext,
} from "@trialrelay/domain";

const tenantA = "tnt_ab12cd34ef56";
const tenantB = "tnt_zzzzzzzzzzzz";
const siteA = "site_ab12cd34ef56";
const siteB = "site_bbbbbbbbbbbb";

function context(overrides: Partial<TrustedCommandContext> = {}): TrustedCommandContext {
  return {
    actorId: "actr_human0001",
    actorType: "human",
    tenantId: tenantA,
    siteId: siteA,
    permissions: ["site:read", "evidence:accept", "evidence:reject", "site:activate"],
    commandId: "cmd_accept0001",
    correlationId: "cor_request01",
    ...overrides,
  };
}

test("a trusted context can satisfy policy without authenticating anyone", () => {
  const decision = authorizeTrustedCommand(
    context(),
    { tenantId: tenantA, siteId: siteA },
    "evidence:accept",
  );
  assert.equal(decision.ok, true);
  assert.equal(decision.value.decision, "policy_allowed");
  assert.equal("authenticated" in decision.value, false);
});

test("missing trusted context, invalid actors, and insufficient permission fail closed", () => {
  const missing = authorizeTrustedCommand(
    null,
    { tenantId: tenantA, siteId: siteA },
    "evidence:accept",
  );
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, "missing_trusted_context");

  const invalid = authorizeTrustedCommand(
    context({ actorType: "reviewer" }),
    { tenantId: tenantA, siteId: siteA },
    "evidence:accept",
  );
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, "invalid_actor");

  const denied = authorizeTrustedCommand(
    context({ permissions: permissionsForRole("site_contributor") ?? [] }),
    { tenantId: tenantA, siteId: siteA },
    "evidence:accept",
  );
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, "insufficient_permission");
});

test("tenant equality does not grant access to another site", () => {
  const tenant = authorizeTrustedCommand(
    context(),
    { tenantId: tenantB, siteId: siteA },
    "evidence:accept",
  );
  assert.equal(tenant.ok, false);
  assert.equal(tenant.error.code, "tenant_mismatch");

  const site = authorizeTrustedCommand(
    context(),
    { tenantId: tenantA, siteId: siteB },
    "evidence:accept",
  );
  assert.equal(site.ok, false);
  assert.equal(site.error.code, "site_mismatch");
});

test("ai actors cannot review evidence or activate a site", () => {
  for (const permission of ["evidence:accept", "evidence:reject", "site:activate"] as const) {
    const decision = authorizeTrustedCommand(
      context({ actorType: "ai", actorId: "actr_model00001" }),
      { tenantId: tenantA, siteId: siteA },
      permission,
    );
    assert.equal(decision.ok, false);
    assert.equal(decision.error.code, "non_human_actor");
  }
});

test("the first matching acceptance applies and a stale version conflicts", () => {
  const applied = decideVersionedEvidenceCommand({
    currentState: "submitted",
    currentVersion: 1,
    expectedVersion: 1,
    operation: "accept",
    idempotencyKey: "idem_key_0001",
    seenIdempotencyKeys: [],
  });
  assert.deepEqual(applied, {
    ok: true,
    value: { outcome: "applied", state: "accepted", version: 2 },
  });

  const conflict = decideVersionedEvidenceCommand({
    currentState: "accepted",
    currentVersion: 2,
    expectedVersion: 1,
    operation: "accept",
    idempotencyKey: "idem_key_0002",
    seenIdempotencyKeys: ["idem_key_0001"],
  });
  assert.deepEqual(conflict, {
    ok: true,
    value: { outcome: "conflict", currentVersion: 2 },
  });
});

test("a duplicate command does not describe a second review", () => {
  const duplicate = decideVersionedEvidenceCommand({
    currentState: "accepted",
    currentVersion: 2,
    expectedVersion: 2,
    operation: "accept",
    idempotencyKey: "idem_key_0001",
    seenIdempotencyKeys: ["idem_key_0001"],
  });
  assert.deepEqual(duplicate, {
    ok: true,
    value: { outcome: "duplicate", state: "accepted", version: 2 },
  });
});

test("rejection can be resubmitted and acceptance cannot transition again", () => {
  const resubmit = decideVersionedEvidenceCommand({
    currentState: "rejected",
    currentVersion: 3,
    expectedVersion: 3,
    operation: "submit",
    idempotencyKey: "idem_key_0003",
    seenIdempotencyKeys: [],
  });
  assert.deepEqual(resubmit, {
    ok: true,
    value: { outcome: "applied", state: "submitted", version: 4 },
  });

  const stuck = decideVersionedEvidenceCommand({
    currentState: "accepted",
    currentVersion: 2,
    expectedVersion: 2,
    operation: "reject",
    idempotencyKey: "idem_key_0004",
    seenIdempotencyKeys: [],
  });
  assert.deepEqual(stuck, {
    ok: true,
    value: { outcome: "invalid_transition", state: "accepted", version: 2 },
  });
});

test("two calls with the same version both report applied and do not prove a lock", () => {
  const input = {
    currentState: "submitted" as const,
    currentVersion: 1,
    expectedVersion: 1,
    operation: "accept" as const,
    idempotencyKey: "idem_key_0009",
    seenIdempotencyKeys: [] as string[],
  };
  assert.deepEqual(decideVersionedEvidenceCommand(input), decideVersionedEvidenceCommand(input));
});

test("audit events require a trusted actor and append without rewriting history", () => {
  const missing = createAuditEvent({
    eventId: "evt_audit00001",
    tenantId: tenantA,
    siteId: siteA,
    actorId: "person",
    commandId: "cmd_accept0001",
    operation: "evidence_accept",
    targetEntity: "evidence_item",
    previousVersion: 1,
    resultingVersion: 2,
    outcome: "applied",
    reasonCode: "policy_allowed",
    timestamp: "2026-12-08T00:00:00Z",
  });
  assert.equal(missing.ok, false);

  const created = createAuditEvent({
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
  });
  assert.equal(created.ok, true);
  const original: [] = [];
  const appended = appendAuditEvent(original, created.value);
  assert.equal(original.length, 0);
  assert.equal(appended.length, 1);
});
