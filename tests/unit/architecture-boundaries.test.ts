import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

function files(directory: string, extension: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...files(full, extension));
    } else if (entry.name.endsWith(extension)) {
      found.push(full);
    }
  }
  return found;
}

function source(relativeDirectory: string, extension: string): string {
  return files(path.join(process.cwd(), relativeDirectory), extension)
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
}

test("domain stays free of UI, storage, and Forge imports", () => {
  const domain = source("packages/domain/src", ".ts");
  assert.equal(domain.includes("@forge/"), false);
  assert.equal(domain.includes("node:fs"), false);
  assert.equal(domain.includes("@trialrelay/infrastructure"), false);
  assert.equal(domain.includes("command-center"), false);
  assert.equal(domain.includes("node:sqlite"), false);
});

test("application and infrastructure do not import the demo session", () => {
  const application = source("packages/application/src", ".ts");
  const infrastructure = source("packages/infrastructure/src", ".ts");
  assert.equal(application.includes("demo-session"), false);
  assert.equal(application.includes("demo-context"), false);
  assert.equal(infrastructure.includes("demo-session"), false);
  assert.equal(infrastructure.includes("apps/command-center"), false);
  assert.equal(application.includes("node:sqlite"), false);
});

test("the browser bundle does not import Node or the persistence adapter", () => {
  const browser = source("apps/command-center/public", ".js");
  assert.equal(browser.includes("node:"), false);
  assert.equal(browser.includes("@trialrelay/infrastructure"), false);
  assert.equal(browser.includes("x-demo-fixture"), false);
  assert.equal(browser.includes("localStorage"), false);
});
