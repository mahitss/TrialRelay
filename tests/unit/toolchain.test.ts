import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("runs on Node.js 24 or newer", () => {
  const major = process.versions.node.split(".")[0];
  assert.ok(major !== undefined);
  assert.ok(Number(major) >= 24);
});

test("domain sources stay free of I/O and Forge SDK imports", () => {
  const sourceDirectory = path.join(root, "packages", "domain", "src");
  const files = readdirSync(sourceDirectory).filter((file) => file.endsWith(".ts"));
  assert.ok(files.length > 0);

  const forbidden = ["@forge/", "node:fs", "node:child_process", "node:http", "node:net"];

  for (const file of files) {
    const source = readFileSync(path.join(sourceDirectory, file), "utf8");
    for (const token of forbidden) {
      assert.equal(source.includes(token), false, `${file} mentions ${token}`);
    }
  }
});
