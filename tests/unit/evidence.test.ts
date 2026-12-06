import assert from "node:assert/strict";
import test from "node:test";

import { applyEvidenceOperation } from "@trialrelay/domain";

test("moves evidence through submission before acceptance or rejection", () => {
  const submitted = applyEvidenceOperation("absent", "submit");
  assert.deepEqual(submitted, { ok: true, value: "submitted" });

  const accepted = applyEvidenceOperation("submitted", "accept");
  assert.deepEqual(accepted, { ok: true, value: "accepted" });

  const rejected = applyEvidenceOperation("submitted", "reject");
  assert.deepEqual(rejected, { ok: true, value: "rejected" });

  const resubmitted = applyEvidenceOperation("rejected", "submit");
  assert.deepEqual(resubmitted, { ok: true, value: "submitted" });
});

test("rejects combined or out-of-order evidence operations", () => {
  const denied = [
    ["absent", "accept"],
    ["absent", "reject"],
    ["submitted", "submit"],
    ["rejected", "accept"],
    ["rejected", "reject"],
    ["accepted", "submit"],
    ["accepted", "accept"],
    ["accepted", "reject"],
    ["draft", "submit"],
    ["submitted", "approve"],
    [null, "submit"],
  ] as const;

  for (const [state, operation] of denied) {
    const result = applyEvidenceOperation(state, operation);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, "invalid_transition");
  }
});
