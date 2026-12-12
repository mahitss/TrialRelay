import assert from "node:assert/strict";
import test from "node:test";

import { DemoContextProvider } from "../../apps/command-center/src/demo-context.ts";
import { DEMO_MODE } from "../../apps/command-center/src/http-boundary.ts";

const sites = { north: "site_000000000001", south: "site_000000000002" };

test("the demo provider refuses every mode except the local synthetic demo", () => {
  assert.throws(() => new DemoContextProvider("production"), /demo_provider_forbidden/);
  assert.throws(() => new DemoContextProvider(""), /demo_provider_forbidden/);
});

test("a browser actor field cannot select the activation authority", () => {
  const provider = new DemoContextProvider(DEMO_MODE);
  const contributor = provider.resolve("contributor_north", sites);
  assert.ok(contributor);
  assert.equal(contributor.permissions.includes("site:activate"), false);
  assert.equal(contributor.actorId === "actr_spoof0001", false);
  const ai = provider.resolve("hostile_ai", sites);
  assert.equal(ai?.actorType, "ai");
  const system = provider.resolve("hostile_system", sites);
  assert.equal(system?.actorType, "system");
  assert.equal(provider.resolve("administrator", sites), null);
});
