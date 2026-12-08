import assert from "node:assert/strict";
import test from "node:test";

import {
  applyEvidenceOperation,
  assertSameTenant,
  decideActivation,
  evaluateReadiness,
  evidenceSatisfiesObligation,
} from "@trialrelay/domain";

const tenantA = "tnt_ab12cd34ef56";
const tenantB = "tnt_zzzzzzzzzzzz";

test("only accepted evidence satisfies an obligation", () => {
  assert.equal(evidenceSatisfiesObligation("accepted"), true);
  for (const state of ["absent", "submitted", "rejected", "under_review", "draft", "", null]) {
    assert.equal(evidenceSatisfiesObligation(state), false);
  }
});

test("submitted evidence is not accepted evidence", () => {
  const submitted = applyEvidenceOperation("absent", "submit");
  assert.equal(submitted.ok, true);
  assert.equal(submitted.value, "submitted");
  assert.equal(evidenceSatisfiesObligation(submitted.value), false);
  const accepted = applyEvidenceOperation("submitted", "accept");
  assert.equal(accepted.ok, true);
  assert.equal(accepted.value, "accepted");
  assert.equal(evidenceSatisfiesObligation(accepted.value), true);
});

test("the pure evidence function does not serialize two reviewers", () => {
  const first = applyEvidenceOperation("submitted", "accept");
  const second = applyEvidenceOperation("submitted", "accept");
  assert.deepEqual(first, second);
  assert.deepEqual(first, { ok: true, value: "accepted" });
});

test("readiness is reproducible and mandatory gaps stay blocking", () => {
  const plan = [
    { key: "training", mandatory: true, state: "unknown" },
    { key: "pharmacy", mandatory: true, state: "waived" },
    { key: "brochure", mandatory: false, state: "submitted" },
  ];
  const first = evaluateReadiness(plan);
  const second = evaluateReadiness([...plan].reverse());
  assert.deepEqual(first, second);
  assert.equal(first.ok, true);
  assert.equal(first.value.outcome, "not_ready");
  assert.deepEqual(first.value.blockers, [
    { scope: "requirement", key: "brochure", reason: "unrecognized_state" },
    { scope: "requirement", key: "pharmacy", reason: "waiver_unverified" },
    { scope: "requirement", key: "training", reason: "unknown" },
  ]);
});

test("an empty obligation plan is not ready", () => {
  const report = evaluateReadiness([]);
  assert.equal(report.ok, true);
  assert.equal(report.value.outcome, "not_ready");
});

test("a different tenant cannot be treated as the same tenant", () => {
  const mismatch = assertSameTenant(tenantA, tenantB);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.error.code, "tenant_mismatch");
});

test("an AI actor cannot be authorized to activate", () => {
  const ruling = decideActivation({
    actor: "ai",
    decision: "activate",
    readiness: "ready",
  });
  assert.deepEqual(ruling, { authorized: false, reason: "non_human_actor" });
});
