import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { permissionsForRole } from "@trialrelay/domain";
import {
  createLocalTestExecutionContext,
  emptyOperationalState,
  OperationalService,
  type Clock,
} from "@trialrelay/application";
import {
  commitOperationalFile,
  diagnosePersistence,
  memoryFileStore,
  nodeFileStore,
  openJsonDatabase,
  PersistenceCommittedError,
  readOperationalFile,
  restoreFromBackup,
  type FileStore,
} from "@trialrelay/infrastructure";

const tenant = "tnt_tenantaaaaaa";
const clock: Clock = { now: () => "2026-12-08T18:00:00Z" };
const file = path.join("mem", "state.json");

function validate(raw: string): void {
  readOperationalFile(raw);
}

function envelope(state: unknown = emptyOperationalState()): string {
  return JSON.stringify({ schemaVersion: 1, validatorVersion: 1, state });
}

function counted(
  inner: FileStore,
  fail: { op: "write" | "read" | "rename" | "remove" | "list"; at: number },
) {
  const seen = { write: 0, read: 0, rename: 0, remove: 0, list: 0 };
  const bump = (op: keyof typeof seen) => {
    seen[op] += 1;
    if (op === fail.op && seen[op] === fail.at) {
      throw new Error(`injected_${op}`);
    }
  };
  return {
    exists: (filePath: string) => inner.exists(filePath),
    read: (filePath: string) => {
      bump("read");
      return inner.read(filePath);
    },
    write: (filePath: string, data: Buffer) => {
      bump("write");
      inner.write(filePath, data);
    },
    remove: (filePath: string) => {
      bump("remove");
      inner.remove(filePath);
    },
    rename: (from: string, to: string) => {
      bump("rename");
      inner.rename(from, to);
    },
    list: (directory: string) => {
      bump("list");
      return inner.list(directory);
    },
  };
}

test("pre-commit failures keep the original bytes", () => {
  const original = envelope();
  const cases: { name: string; store: FileStore; body: string; pattern: RegExp }[] = [
    {
      name: "temp write",
      store: counted(memoryFileStore({ [file]: Buffer.from(original) }), { op: "write", at: 1 }),
      body: original,
      pattern: /persistence_temp_write_failed/,
    },
    {
      name: "temp read",
      store: counted(memoryFileStore({ [file]: Buffer.from(original) }), { op: "read", at: 1 }),
      body: original,
      pattern: /persistence_temp_invalid/,
    },
    {
      name: "malformed",
      store: memoryFileStore({ [file]: Buffer.from(original) }),
      body: "{",
      pattern: /persistence_temp_invalid/,
    },
    {
      name: "invalid state",
      store: memoryFileStore({ [file]: Buffer.from(original) }),
      body: JSON.stringify({ schemaVersion: 1, validatorVersion: 1, state: { studies: [] } }),
      pattern: /persistence_temp_invalid/,
    },
  ];
  for (const item of cases) {
    assert.throws(() => {
      commitOperationalFile(file, item.body, item.store, validate, { backup: false });
    }, item.pattern);
    assert.equal(item.store.read(file).toString("utf8"), original);
  }
  const cleanup = counted(memoryFileStore({ [file]: Buffer.from(original) }), {
    op: "remove",
    at: 1,
  });
  assert.throws(() => {
    commitOperationalFile(file, "{", cleanup, validate, { backup: false });
  }, /persistence_temp_cleanup_failed/);
  assert.equal(cleanup.read(file).toString("utf8"), original);
  assert.equal(
    cleanup.list("mem").some((name) => name.endsWith(".tmp")),
    true,
  );
});

test("replacement failures restore the original until the destination is validated", () => {
  const original = envelope();
  const next = envelope({
    ...emptyOperationalState(),
    sequences: { stdy: 1 },
    studies: [
      {
        id: "stdy_000000000001",
        tenantId: tenant,
        code: "study-alpha",
        status: "active",
        version: 1,
        createdBy: "actr_operator01",
      },
    ],
  });
  const holdingFail = counted(memoryFileStore({ [file]: Buffer.from(original) }), {
    op: "rename",
    at: 1,
  });
  assert.throws(() => {
    commitOperationalFile(file, next, holdingFail, validate, { backup: false });
  }, /persistence_replace_failed/);
  assert.equal(holdingFail.read(file).toString("utf8"), original);
  assert.equal(holdingFail.exists(`${file}.holding`), false);

  const installFail = counted(memoryFileStore({ [file]: Buffer.from(original) }), {
    op: "rename",
    at: 2,
  });
  assert.throws(() => {
    commitOperationalFile(file, next, installFail, validate, { backup: false });
  }, /persistence_replace_failed/);
  assert.equal(installFail.read(file).toString("utf8"), original);

  const readFail = counted(memoryFileStore({ [file]: Buffer.from(original) }), {
    op: "read",
    at: 2,
  });
  assert.throws(() => {
    commitOperationalFile(file, next, readFail, validate, { backup: false });
  }, /persistence_replace_failed/);
  assert.equal(readFail.read(file).toString("utf8"), original);

  const occupied = memoryFileStore({
    [file]: Buffer.from(original),
    [`${file}.holding`]: Buffer.from(original),
  });
  assert.throws(() => {
    commitOperationalFile(file, next, occupied, validate, { backup: false });
  }, /holding_exists/);
  assert.equal(occupied.read(file).toString("utf8"), original);
});

test("cleanup after commit keeps the new bytes and recovery finishes the cleanup", () => {
  const original = envelope();
  const next = envelope({
    ...emptyOperationalState(),
    sequences: { stdy: 1 },
    studies: [
      {
        id: "stdy_000000000001",
        tenantId: tenant,
        code: "study-alpha",
        status: "active",
        version: 1,
        createdBy: "actr_operator01",
      },
    ],
  });
  const store = counted(memoryFileStore({ [file]: Buffer.from(original) }), {
    op: "remove",
    at: 1,
  });
  assert.throws(
    () => {
      commitOperationalFile(file, next, store, validate, { backup: false });
    },
    (error: unknown) => error instanceof PersistenceCommittedError,
  );
  assert.equal(store.read(file).toString("utf8"), next);
  assert.equal(store.exists(`${file}.holding`), true);
  const reopened = diagnosePersistence(file, store, validate);
  assert.equal(reopened.action, "load");
  assert.equal(reopened.raw, next);
  assert.equal(store.exists(`${file}.holding`), false);
});

test("restart diagnostics do not choose between valid candidates", () => {
  const original = envelope();
  const other = envelope({
    ...emptyOperationalState(),
    sequences: { stdy: 1 },
    studies: [
      {
        id: "stdy_000000000001",
        tenantId: tenant,
        code: "study-beta",
        status: "active",
        version: 1,
        createdBy: "actr_operator01",
      },
    ],
  });
  const only = memoryFileStore({ [file]: Buffer.from(original) });
  assert.equal(diagnosePersistence(file, only, validate).action, "load");
  const invalidTemp = memoryFileStore({
    [file]: Buffer.from(original),
    [`${file}.111.tmp`]: Buffer.from("{"),
  });
  const invalidResult = diagnosePersistence(file, invalidTemp, validate);
  assert.equal(invalidResult.action, "blocked");
  assert.equal(invalidResult.code, "recovery_candidate_conflict");
  assert.equal(invalidTemp.read(`${file}.111.tmp`).toString("utf8"), "{");
  assert.equal(invalidTemp.read(file).toString("utf8"), original);
  const differentTemp = memoryFileStore({
    [file]: Buffer.from(original),
    [`${file}.222.tmp`]: Buffer.from(other),
  });
  assert.equal(diagnosePersistence(file, differentTemp, validate).action, "blocked");
  const holdingOnly = memoryFileStore({ [`${file}.holding`]: Buffer.from(original) });
  assert.equal(diagnosePersistence(file, holdingOnly, validate).action, "load");
  assert.equal(holdingOnly.read(file).toString("utf8"), original);
  const tempOnly = memoryFileStore({ [`${file}.333.tmp`]: Buffer.from(original) });
  const tempDiagnosis = diagnosePersistence(file, tempOnly, validate);
  assert.equal(tempDiagnosis.action, "blocked");
  assert.equal(tempDiagnosis.code, "temp_candidate");
  const backupOnly = memoryFileStore({ [`${file}.bak`]: Buffer.from(original) });
  const backupDiagnosis = diagnosePersistence(file, backupOnly, validate);
  assert.equal(backupDiagnosis.action, "blocked");
  assert.equal(backupDiagnosis.code, "backup_available");
  restoreFromBackup(file, backupOnly, validate);
  assert.equal(backupOnly.read(file).toString("utf8"), original);
  const mismatch = memoryFileStore({
    [file]: Buffer.from(original),
    [`${file}.bak`]: Buffer.from(other),
  });
  const mismatchDiagnosis = diagnosePersistence(file, mismatch, validate);
  assert.equal(mismatchDiagnosis.action, "blocked");
  assert.equal(mismatchDiagnosis.code, "backup_mismatch");
  const many = memoryFileStore({
    [`${file}.1.tmp`]: Buffer.from(original),
    [`${file}.2.tmp`]: Buffer.from(other),
  });
  const manyDiagnosis = diagnosePersistence(file, many, validate);
  assert.equal(manyDiagnosis.action, "blocked");
  assert.equal(manyDiagnosis.code, "multiple_candidates");
  const both = memoryFileStore({
    [`${file}.holding`]: Buffer.from(original),
    [`${file}.444.tmp`]: Buffer.from(other),
  });
  assert.equal(diagnosePersistence(file, both, validate).action, "blocked");
  const abandoned = memoryFileStore({
    [file]: Buffer.from(original),
    [`${file}.restore`]: Buffer.from(other),
  });
  const abandonedDiagnosis = diagnosePersistence(file, abandoned, validate);
  assert.equal(abandonedDiagnosis.action, "blocked");
  assert.equal(abandonedDiagnosis.code, "abandoned_restore");
  const corruptHolding = memoryFileStore({
    [file]: Buffer.from(original),
    [`${file}.holding`]: Buffer.from("{"),
  });
  const corruptHoldingDiagnosis = diagnosePersistence(file, corruptHolding, validate);
  assert.equal(corruptHoldingDiagnosis.action, "blocked");
  assert.equal(corruptHoldingDiagnosis.code, "corrupt_holding");
});

test("a failed commit does not return applied and a retry uses the committed bytes", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m0034-"));
  const target = path.join(directory, "state.json");
  const store = memoryFileStore();
  let removals = 0;
  const failing = {
    ...store,
    remove: (filePath: string) => {
      removals += 1;
      if (removals === 1 && filePath.endsWith(".holding")) {
        throw new Error("injected_remove");
      }
      store.remove(filePath);
    },
  };
  const database = openJsonDatabase(target, failing);
  const operator = createLocalTestExecutionContext({
    actorId: "actr_operator01",
    actorType: "human",
    tenantId: tenant,
    siteId: null,
    permissions: permissionsForRole("study_operator") ?? [],
    correlationId: "cor_crash0004",
  });
  const service = new OperationalService(database, clock);
  const first = await service.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_crash0001",
  });
  assert.equal(first.outcome, "applied");
  await assert.rejects(
    () => service.createStudy(operator, { code: "study-beta", idempotencyKey: "idem_crash0002" }),
    (error: unknown) => error instanceof PersistenceCommittedError,
  );
  const retry = await service.createStudy(operator, {
    code: "study-beta",
    idempotencyKey: "idem_crash0002",
  });
  assert.equal(retry.outcome, "duplicate");
  const reader = createLocalTestExecutionContext({
    actorId: "actr_reader0001",
    actorType: "human",
    tenantId: tenant,
    siteId: null,
    permissions: permissionsForRole("study_reader") ?? [],
    correlationId: "cor_crash0004",
  });
  const hidden = await service.createStudy(reader, {
    code: "study-beta",
    idempotencyKey: "idem_crash0002",
  });
  assert.equal(hidden.outcome, "denied");
  assert.equal("value" in hidden, false);
  const chain = readOperationalFile(store.read(target).toString("utf8"));
  assert.equal(chain.audits.length > 0, true);
  assert.equal(chain.auditIntegrity.entries.length, chain.audits.length);
});

test("Windows filesystem replacement and restart diagnostics", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m0034-win-"));
  const target = path.join(directory, "state.json");
  const store = nodeFileStore();
  const original = envelope();
  commitOperationalFile(target, original, store, validate, { backup: false });
  const next = envelope({
    ...emptyOperationalState(),
    sequences: { stdy: 1 },
    studies: [
      {
        id: "stdy_000000000001",
        tenantId: tenant,
        code: "study-alpha",
        status: "active",
        version: 1,
        createdBy: "actr_operator01",
      },
    ],
  });
  commitOperationalFile(target, next, store, validate, { backup: false });
  assert.equal(readFileSync(target, "utf8"), next);
  const before = readFileSync(target, "utf8");
  writeFileSync(`${target}.999.tmp`, "{partial");
  const kept = diagnosePersistence(target, store, validate);
  assert.equal(kept.action, "blocked");
  assert.equal(kept.code, "recovery_candidate_conflict");
  assert.equal(readFileSync(`${target}.999.tmp`, "utf8"), "{partial");
  assert.equal(readFileSync(target, "utf8"), before);
  writeFileSync(`${target}.bak`, original);
  const mismatch = diagnosePersistence(target, store, validate);
  assert.equal(mismatch.action, "blocked");
  assert.equal(mismatch.code, "backup_mismatch");
  assert.equal(readFileSync(target, "utf8"), next);
});
