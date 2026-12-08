import assert from "node:assert/strict";
import test from "node:test";

import {
  diagnoseInvocation,
  type ClientPayload,
  type TrustedContext,
} from "../../apps/forge-app/src/diagnostic-authorization.ts";

const installationA = "ari-install-aaaa1111";
const installationB = "ari-install-bbbb2222";
const account = "acct-human-001";

function trusted(overrides: Partial<TrustedContext> = {}): TrustedContext {
  return {
    invocation: "resolver",
    accountId: account,
    installationId: installationA,
    cloudId: "cloud-synthetic-1",
    environmentType: "DEVELOPMENT",
    ...overrides,
  };
}

function diagnose(
  context: TrustedContext,
  payload: ClientPayload = {},
  extras: {
    recordInstallationId?: string | null;
    operationId?: string | null;
    seen?: ReadonlySet<string>;
  } = {},
) {
  return diagnoseInvocation({
    trusted: context,
    payload,
    recordInstallationId: extras.recordInstallationId ?? null,
    operationId: extras.operationId ?? null,
    seenOperationIds: extras.seen ?? new Set<string>(),
  });
}

test("synthetic resolver context can satisfy fixture preconditions without authenticating anyone", () => {
  const decision = diagnose(trusted());
  assert.equal(decision.fixturePreconditionsSatisfied, true);
  assert.equal(decision.reason, "resolver_fixture_preconditions_satisfied");
  assert.equal(decision.trustedAccountId, account);
  assert.equal(decision.serverTenantKey, `installation:${installationA}`);
  assert.equal(decision.readiness, "not_ready");
  assert.equal("humanAuthorized" in decision, false);
  assert.equal("effectApplied" in decision, false);
});

test("missing principal denies a human-only action", () => {
  for (const accountId of [null, "", "   ", "short"]) {
    const decision = diagnose(trusted({ accountId }));
    assert.equal(decision.fixturePreconditionsSatisfied, false);
    assert.equal(decision.reason, "missing_principal");
    assert.equal(decision.readiness, "not_ready");
  }
});

test("forged client actor, account, and tenant are ignored", () => {
  const missing = diagnose(trusted({ accountId: null }), {
    actor: "human",
    accountId: account,
    tenantId: `installation:${installationA}`,
    installationId: installationA,
  });
  assert.equal(missing.fixturePreconditionsSatisfied, false);
  assert.equal(missing.reason, "missing_principal");
  assert.equal(missing.trustedAccountId, null);

  const present = diagnose(trusted(), {
    actor: "ai",
    accountId: "forged-account",
    tenantId: `installation:${installationB}`,
    installationId: installationB,
  });
  assert.equal(present.fixturePreconditionsSatisfied, true);
  assert.equal(present.trustedAccountId, account);
  assert.equal(present.trustedInstallationId, installationA);
  assert.equal(present.serverTenantKey, `installation:${installationA}`);
});

test("scheduled invocation cannot receive human authorization", () => {
  const decision = diagnose(trusted({ invocation: "scheduled", accountId: account }), {
    actor: "human",
    accountId: account,
  });
  assert.equal(decision.fixturePreconditionsSatisfied, false);
  assert.equal(decision.reason, "automated_invocation");
  assert.equal(decision.readiness, "not_ready");
});

test("missing or invalid installation context is denied", () => {
  const missing = diagnose(trusted({ installationId: null }));
  assert.equal(missing.reason, "missing_installation");
  assert.equal(missing.fixturePreconditionsSatisfied, false);

  const blank = diagnose(trusted({ installationId: "   " }));
  assert.equal(blank.reason, "missing_installation");

  const invalid = diagnose(trusted({ installationId: "bad id" }));
  assert.equal(invalid.reason, "invalid_installation");
  assert.equal(invalid.serverTenantKey, null);
});

test("installation mismatch and cross-install access are denied", () => {
  const mismatch = diagnose(
    trusted(),
    { tenantId: `installation:${installationB}` },
    {
      recordInstallationId: installationB,
    },
  );
  assert.equal(mismatch.fixturePreconditionsSatisfied, false);
  assert.equal(mismatch.reason, "installation_mismatch");
  assert.equal(mismatch.serverTenantKey, `installation:${installationA}`);
  assert.equal(mismatch.readiness, "not_ready");
});

test("a repeated operation id is rejected by the in-memory fixture", () => {
  const first = diagnose(trusted(), {}, { operationId: "op-1" });
  assert.equal(first.fixturePreconditionsSatisfied, true);
  assert.equal(first.readiness, "not_ready");

  const second = diagnose(
    trusted(),
    { actor: "human" },
    {
      operationId: "op-1",
      seen: new Set(["op-1"]),
    },
  );
  assert.equal(second.fixturePreconditionsSatisfied, false);
  assert.equal(second.reason, "duplicate_operation");
  assert.equal(second.readiness, "not_ready");
  assert.equal("effectApplied" in second, false);
});
