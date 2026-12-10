import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import test from "node:test";

import { emptyOperationalState } from "@trialrelay/application";
import {
  commitOperationalFile,
  diagnosePersistence,
  memoryFileStore,
  nodeFileStore,
  readOperationalFile,
  type FileStore,
} from "@trialrelay/infrastructure";

const file = path.join("mem", "state.json");

function validate(raw: string): void {
  readOperationalFile(raw);
}

function envelope(): string {
  return JSON.stringify({ schemaVersion: 1, validatorVersion: 1, state: emptyOperationalState() });
}

function digest(raw: string): string {
  return createHash("sha256").update(Buffer.from(raw, "utf8")).digest("hex");
}

function storeOf(files: Record<string, string>): FileStore {
  return memoryFileStore(
    Object.fromEntries(Object.entries(files).map(([key, value]) => [key, Buffer.from(value)])),
  );
}

test("an uncommitted destination does not delete unresolved candidates", () => {
  const raw = envelope();
  const cases: { name: string; extra: Record<string, string>; code: string }[] = [
    {
      name: "invalid tmp",
      extra: { [`${file}.1.tmp`]: "{tmp" },
      code: "recovery_candidate_conflict",
    },
    {
      name: "different tmp",
      extra: { [`${file}.2.tmp`]: raw.replace("sequences", "sequences") },
      code: "recovery_candidate_conflict",
    },
    {
      name: "invalid restore",
      extra: { [`${file}.restore`]: "{restore" },
      code: "abandoned_restore",
    },
    {
      name: "invalid holding",
      extra: { [`${file}.holding`]: "{holding" },
      code: "corrupt_holding",
    },
    { name: "invalid backup", extra: { [`${file}.bak`]: "{backup" }, code: "corrupt_backup" },
  ];
  for (const item of cases) {
    const files = { [file]: raw, ...item.extra };
    const store = storeOf(files);
    const result = diagnosePersistence(file, store, validate);
    assert.equal(result.action, "blocked", item.name);
    assert.equal(result.code, item.code, item.name);
    for (const [key, value] of Object.entries(files)) {
      assert.equal(store.read(key).toString("utf8"), value, item.name);
    }
  }
  const base = storeOf({ [file]: raw, [`${file}.3.tmp`]: "secret-bytes" });
  const blind: FileStore = {
    ...base,
    read: (filePath) => {
      if (filePath.endsWith(".3.tmp")) {
        throw new Error("injected_read");
      }
      return base.read(filePath);
    },
  };
  const unreadable = diagnosePersistence(file, blind, validate);
  assert.equal(unreadable.action, "blocked");
  assert.equal(unreadable.code, "recovery_candidate_conflict");
  assert.equal(base.read(`${file}.3.tmp`).toString("utf8"), "secret-bytes");
});

test("legacy markers do not prove a holding file and versioned markers do", () => {
  const raw = envelope();
  const legacy = storeOf({
    [file]: raw,
    [`${file}.commit`]: digest(raw),
    [`${file}.holding`]: raw,
  });
  const legacyResult = diagnosePersistence(file, legacy, validate);
  assert.equal(legacyResult.action, "blocked");
  assert.equal(legacyResult.code, "holding_unproven");
  assert.equal(legacy.read(`${file}.holding`).toString("utf8"), raw);

  const versioned = storeOf({
    [file]: raw,
    [`${file}.commit`]: `v1:${digest(raw)}:${digest(raw)}`,
    [`${file}.holding`]: raw,
  });
  const cleaned = diagnosePersistence(file, versioned, validate);
  assert.equal(cleaned.action, "load");
  assert.equal(versioned.exists(`${file}.holding`), false);
  assert.equal(versioned.read(file).toString("utf8"), raw);

  const future = storeOf({
    [file]: raw,
    [`${file}.commit`]: "v9:not-a-known-marker",
  });
  const futureResult = diagnosePersistence(file, future, validate);
  assert.equal(futureResult.action, "blocked");
  assert.equal(futureResult.code, "commit_marker_malformed");
  assert.equal(future.read(`${file}.commit`).toString("utf8"), "v9:not-a-known-marker");
});

test("Windows replacement still reloads and does not discard an invalid temporary file", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m0037-"));
  const target = path.join(directory, "state.json");
  const windows = nodeFileStore();
  const first = envelope();
  commitOperationalFile(target, first, windows, validate, { backup: false });
  commitOperationalFile(target, first, windows, validate, { backup: false });
  assert.equal(readFileSync(target, "utf8"), first);
  writeFileSync(target + ".999.tmp", "{partial");
  const blocked = diagnosePersistence(target, windows, validate);
  assert.equal(blocked.action, "blocked");
  assert.equal(readFileSync(target + ".999.tmp", "utf8"), "{partial");
  assert.equal(readFileSync(target, "utf8"), first);
});
