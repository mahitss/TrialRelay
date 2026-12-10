import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import test from "node:test";

import { emptyOperationalState } from "@trialrelay/application";
import {
  diagnosePersistence,
  memoryFileStore,
  nodeFileStore,
  readOperationalFile,
  restoreFromBackup,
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

function open(files: Record<string, string>): FileStore {
  return memoryFileStore(
    Object.fromEntries(Object.entries(files).map(([key, value]) => [key, Buffer.from(value)])),
  );
}

test("a matching marker does not delete unresolved candidates", () => {
  const raw = envelope();
  const invalidTemp = open({
    [file]: raw,
    [`${file}.commit`]: digest(raw),
    [`${file}.111.tmp`]: "{kept",
  });
  const invalidResult = diagnosePersistence(file, invalidTemp, validate);
  assert.equal(invalidResult.action, "blocked");
  assert.equal(invalidResult.code, "recovery_candidate_conflict");
  assert.equal(invalidTemp.read(`${file}.111.tmp`).toString("utf8"), "{kept");
  assert.equal(invalidTemp.read(`${file}.commit`).toString("utf8"), digest(raw));

  const base = open({
    [file]: raw,
    [`${file}.commit`]: digest(raw),
    [`${file}.222.tmp`]: "bytes",
  });
  const blind: FileStore = {
    ...base,
    read: (filePath) => {
      if (filePath.endsWith(".222.tmp")) {
        throw new Error("injected_read");
      }
      return base.read(filePath);
    },
  };
  const unreadableResult = diagnosePersistence(file, blind, validate);
  assert.equal(unreadableResult.action, "blocked");
  assert.equal(unreadableResult.code, "recovery_candidate_conflict");
  assert.equal(base.read(`${file}.222.tmp`).toString("utf8"), "bytes");

  const invalidRestore = open({
    [file]: raw,
    [`${file}.commit`]: digest(raw),
    [`${file}.restore`]: "{restore",
  });
  assert.equal(diagnosePersistence(file, invalidRestore, validate).action, "blocked");
  assert.equal(invalidRestore.read(`${file}.restore`).toString("utf8"), "{restore");

  const invalidHolding = open({
    [file]: raw,
    [`${file}.commit`]: digest(raw),
    [`${file}.holding`]: "{holding",
  });
  const holdingResult = diagnosePersistence(file, invalidHolding, validate);
  assert.equal(holdingResult.action, "blocked");
  assert.equal(holdingResult.code, "corrupt_holding");
  assert.equal(invalidHolding.read(`${file}.holding`).toString("utf8"), "{holding");

  const identical = open({
    [file]: raw,
    [`${file}.commit`]: `v1:${digest(raw)}:${digest(raw)}`,
    [`${file}.333.tmp`]: raw,
    [`${file}.holding`]: raw,
  });
  const cleaned = diagnosePersistence(file, identical, validate);
  assert.equal(cleaned.action, "load");
  assert.equal(identical.exists(`${file}.333.tmp`), false);
  assert.equal(identical.exists(`${file}.holding`), false);
  assert.equal(identical.read(file).toString("utf8"), raw);
});

test("backup restoration rejects an invalid temporary file and preserves both copies", () => {
  const backup = envelope();
  const previous = "{previous";
  const store = open({
    [file]: previous,
    [`${file}.bak`]: backup,
    [`${file}.9.tmp`]: "{temp",
  });
  assert.throws(() => {
    restoreFromBackup(file, store, validate);
  }, /backup_restore_conflict/);
  assert.equal(store.read(file).toString("utf8"), previous);
  assert.equal(store.read(`${file}.bak`).toString("utf8"), backup);
  assert.equal(store.read(`${file}.9.tmp`).toString("utf8"), "{temp");
});

test("listing failure and real filesystem restore stay distinct", () => {
  const store = open({ [file]: envelope() });
  const blind: FileStore = {
    ...store,
    list: () => {
      throw new Error("injected_list");
    },
  };
  const listed = diagnosePersistence(file, blind, validate);
  assert.equal(listed.action, "blocked");
  assert.equal(listed.code, "recovery_candidate_listing_failed");
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m0036-"));
  const target = path.join(directory, "state.json");
  const windows = nodeFileStore();
  windows.write(`${target}.bak`, Buffer.from(envelope()));
  restoreFromBackup(target, windows, validate);
  assert.equal(readFileSync(target, "utf8"), envelope());
  assert.equal(readFileSync(`${target}.bak`, "utf8"), envelope());
  assert.equal(diagnosePersistence(target, windows, validate).action, "load");
});
