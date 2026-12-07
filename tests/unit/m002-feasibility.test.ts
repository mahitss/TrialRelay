import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { evaluateReadiness } from "@trialrelay/domain";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("EXP-03 domain package imports without a Forge SDK", () => {
  const sourceDirectory = path.join(root, "packages", "domain", "src");
  const sources = readdirSync(sourceDirectory).filter((file) => file.endsWith(".ts"));
  assert.ok(sources.length > 0);

  for (const file of sources) {
    const source = readFileSync(path.join(sourceDirectory, file), "utf8");
    assert.equal(source.includes("@forge/"), false, file);
  }

  const supplied = {
    key: "training",
    mandatory: true,
    state: "waived",
    actor: "human",
    waiverId: "client",
  };
  const report = evaluateReadiness([supplied]);
  assert.equal(report.ok, true);
  assert.equal(report.value.outcome, "not_ready");
  assert.deepEqual(report.value.blockers, [
    { scope: "requirement", key: "training", reason: "waiver_unverified" },
  ]);
});

test("EXP-08 placeholder manifest is not a registered Forge app", () => {
  const manifest = readFileSync(
    path.join(root, "apps", "forge-app", "manifest.template.yml"),
    "utf8",
  );
  const activeLines = manifest
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  assert.deepEqual(activeLines, []);
  assert.equal(manifest.includes("ari:cloud:ecosystem::app/"), false);
});
