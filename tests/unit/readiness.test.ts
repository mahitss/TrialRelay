import assert from "node:assert/strict";
import test from "node:test";

import { evaluateReadiness, type RequirementAssessmentInput } from "@trialrelay/domain";

function requirement(key: string, mandatory: boolean, state: string): RequirementAssessmentInput {
  return { key, mandatory, state };
}

test("is not ready when the plan has no requirements", () => {
  const report = evaluateReadiness([]);
  assert.equal(report.ok, true);
  assert.equal(report.value.outcome, "not_ready");
  assert.deepEqual(report.value.blockers, [{ scope: "plan", reason: "no_requirements" }]);
});

test("is ready when every mandatory requirement is satisfied", () => {
  const report = evaluateReadiness([
    requirement("training", true, "satisfied"),
    requirement("optional-note", false, "unsatisfied"),
    requirement("optional-unknown", false, "unknown"),
    requirement("optional-waiver", false, "waived"),
  ]);

  assert.equal(report.ok, true);
  assert.equal(report.value.outcome, "ready");
  assert.deepEqual(report.value.blockers, []);
});

test("fails closed on mandatory unknown, unsatisfied, and unrecognized states", () => {
  const report = evaluateReadiness([
    requirement("training", true, "unknown"),
    requirement("pharmacy", true, "unsatisfied"),
    requirement("lab", true, "pending"),
  ]);

  assert.equal(report.ok, true);
  assert.equal(report.value.outcome, "not_ready");
  assert.deepEqual(report.value.blockers, [
    { scope: "requirement", key: "lab", reason: "unrecognized_state" },
    { scope: "requirement", key: "pharmacy", reason: "unsatisfied" },
    { scope: "requirement", key: "training", reason: "unknown" },
  ]);
});

test("fails closed when an optional requirement has an unrecognized state", () => {
  const report = evaluateReadiness([requirement("brochure", false, "pending")]);
  assert.equal(report.ok, true);
  assert.equal(report.value.outcome, "not_ready");
  assert.deepEqual(report.value.blockers, [
    { scope: "requirement", key: "brochure", reason: "unrecognized_state" },
  ]);
});

test("returns the same blockers regardless of input order", () => {
  const first = evaluateReadiness([
    requirement("zeta", true, "unknown"),
    requirement("alpha", true, "unsatisfied"),
  ]);
  const second = evaluateReadiness([
    requirement("alpha", true, "unsatisfied"),
    requirement("zeta", true, "unknown"),
  ]);

  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
});

test("fails closed when a mandatory requirement is waived", () => {
  const onlyWaived = evaluateReadiness([requirement("training", true, "waived")]);
  assert.equal(onlyWaived.ok, true);
  assert.equal(onlyWaived.value.outcome, "not_ready");
  assert.deepEqual(onlyWaived.value.blockers, [
    { scope: "requirement", key: "training", reason: "waiver_unverified" },
  ]);

  const mixed = evaluateReadiness([
    requirement("pharmacy", true, "satisfied"),
    requirement("training", true, "waived"),
  ]);
  assert.equal(mixed.ok, true);
  assert.equal(mixed.value.outcome, "not_ready");
  assert.deepEqual(mixed.value.blockers, [
    { scope: "requirement", key: "training", reason: "waiver_unverified" },
  ]);
});

test("keeps a mandatory waiver blocked when the client supplies actor or waiver fields", () => {
  const supplied = {
    key: "training",
    mandatory: true,
    state: "waived",
    actor: "human",
    waiverId: "tnt_ab12cd34ef56",
    approvedBy: "human",
  };
  const report = evaluateReadiness([supplied]);

  assert.equal(report.ok, true);
  assert.equal(report.value.outcome, "not_ready");
  assert.deepEqual(report.value.blockers, [
    { scope: "requirement", key: "training", reason: "waiver_unverified" },
  ]);
});

test("sorts multiple unverified mandatory waivers with other blockers", () => {
  const report = evaluateReadiness([
    requirement("zeta", true, "waived"),
    requirement("alpha", true, "unknown"),
    requirement("middle", true, "waived"),
  ]);

  assert.equal(report.ok, true);
  assert.deepEqual(report.value.blockers, [
    { scope: "requirement", key: "alpha", reason: "unknown" },
    { scope: "requirement", key: "middle", reason: "waiver_unverified" },
    { scope: "requirement", key: "zeta", reason: "waiver_unverified" },
  ]);
});

test("treats a waiver state with unexpected spelling as unrecognized", () => {
  const report = evaluateReadiness([requirement("training", true, "Waived")]);
  assert.equal(report.ok, true);
  assert.equal(report.value.outcome, "not_ready");
  assert.deepEqual(report.value.blockers, [
    { scope: "requirement", key: "training", reason: "unrecognized_state" },
  ]);
});

test("rejects duplicate keys, blank keys, and malformed flags", () => {
  const duplicate = evaluateReadiness([
    requirement("training", true, "satisfied"),
    requirement("training", true, "unsatisfied"),
  ]);
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.error.code, "invalid_requirement");

  const blank = evaluateReadiness([requirement("", true, "satisfied")]);
  assert.equal(blank.ok, false);

  const prose = evaluateReadiness([requirement("Patient consented at site", true, "satisfied")]);
  assert.equal(prose.ok, false);

  const badFlag = evaluateReadiness([{ key: "training", mandatory: "yes", state: "satisfied" }]);
  assert.equal(badFlag.ok, false);
  assert.equal(badFlag.error.code, "invalid_requirement");
});
