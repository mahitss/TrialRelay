import assert from "node:assert/strict";
import test from "node:test";

import { decideActivation } from "@trialrelay/domain";

test("authorizes a human activation only when readiness is ready", () => {
  assert.deepEqual(decideActivation({ actor: "human", decision: "activate", readiness: "ready" }), {
    authorized: true,
    reason: "human_activation",
  });

  assert.deepEqual(
    decideActivation({ actor: "human", decision: "activate", readiness: "not_ready" }),
    { authorized: false, reason: "not_ready" },
  );
});

test("authorizes a human decline in either readiness state", () => {
  for (const readiness of ["ready", "not_ready"]) {
    assert.deepEqual(decideActivation({ actor: "human", decision: "decline", readiness }), {
      authorized: true,
      reason: "human_decline",
    });
  }
});

test("denies AI and system actors, including decline", () => {
  for (const actor of ["ai", "system"]) {
    for (const decision of ["activate", "decline"]) {
      assert.deepEqual(decideActivation({ actor, decision, readiness: "ready" }), {
        authorized: false,
        reason: "non_human_actor",
      });
    }
  }
});

test("denies unrecognized activation input", () => {
  const samples = [
    { actor: "reviewer", decision: "activate", readiness: "ready" },
    { actor: "human", decision: "approve", readiness: "ready" },
    { actor: "human", decision: "activate", readiness: "unknown" },
    { actor: 1, decision: "activate", readiness: "ready" },
  ];

  for (const sample of samples) {
    assert.deepEqual(decideActivation(sample), {
      authorized: false,
      reason: "unrecognized_activation_input",
    });
  }
});
