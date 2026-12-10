import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createAuditEvent, permissionsForRole } from "@trialrelay/domain";
import {
  createLocalTestExecutionContext,
  emptyOperationalState,
  extendAuditChain,
  hashAuditEvent,
  OperationalService,
  planMigrations,
  validateOperationalState,
  type Clock,
  type OperationalMigration,
} from "@trialrelay/application";
import {
  commitOperationalFile,
  diagnosePersistence,
  memoryFileStore,
  nodeFileStore,
  openJsonDatabase,
  readOperationalFile,
  restoreFromBackup,
  TransactionalDatabase,
  type FileStore,
} from "@trialrelay/infrastructure";

const tenant = "tnt_tenantaaaaaa";
const clock: Clock = { now: () => "2026-12-08T16:00:00Z" };
const file = path.join("mem", "state.json");

function validate(raw: string): void {
  readOperationalFile(raw);
}

function envelope(state: unknown = emptyOperationalState()): string {
  return JSON.stringify({ schemaVersion: 1, validatorVersion: 1, state });
}

function step(
  fromVersion: number,
  toVersion: number,
  apply?: (state: unknown) => unknown,
): OperationalMigration {
  return { fromVersion, toVersion, apply: apply ?? ((state) => state) };
}

test("migration planner accepts only a forward chain to the target", () => {
  assert.equal(planMigrations(1, 2, [step(1, 2)]).steps.length, 1);
  assert.equal(
    planMigrations(1, 3, [step(1, 2), step(2, 3)])
      .steps.map((item) => item.toVersion)
      .join(","),
    "2,3",
  );
  assert.throws(() => planMigrations(1, 3, [step(1, 2)]), /migration_gap/);
  assert.throws(() => planMigrations(1, 3, [step(1, 2), step(1, 3)]), /duplicate_transition/);
  assert.throws(() => planMigrations(1, 2, [step(1, 2), step(2, 1)]), /backward_migration/);
  assert.throws(() => planMigrations(1, 2, [step(0, 1)]), /invalid_migration_version/);
  assert.throws(() => planMigrations(1, 2, [step(1, 1)]), /invalid_migration_version/);
  assert.throws(() => planMigrations(1, 2, [step(1, 3)]), /migration_overshoot/);
  assert.throws(() => planMigrations(1, 2, [step(1, 2), step(8, 9)]), /unreachable_migration/);
  assert.throws(
    () => readOperationalFile(JSON.stringify({ schemaVersion: 2, state: {} }), [step(2, 3)]),
    /migration_overshoot|migration_gap/,
  );
});

test("a throwing or invalid migration does not replace the file", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m0033-plan-"));
  const target = path.join(directory, "state.json");
  const original = JSON.stringify({ schemaVersion: 2, state: { unexpected: true } });
  writeFileSync(target, original);
  assert.throws(() =>
    readOperationalFile(original, [
      step(2, 1, () => {
        throw new Error("boom");
      }),
    ]),
  );
  assert.equal(readFileSync(target, "utf8"), original);
  assert.throws(
    () => readOperationalFile(original, [step(2, 1, () => ({ not: "state" }))]),
    /migration_plan:backward_migration|invalid_operational_file:state|migration_failed/,
  );
  assert.equal(readFileSync(target, "utf8"), original);
});

test("persistence failures leave the original file in place", () => {
  const original = envelope();
  const failingWrite = wrap(memoryFileStore({ [file]: Buffer.from(original) }), {
    failWrite: (candidate) => candidate.endsWith(".tmp"),
  });
  assert.throws(() => {
    commitOperationalFile(file, original, failingWrite, validate, { backup: false });
  }, /persistence_temp_write_failed/);
  assert.equal(failingWrite.read(file).toString("utf8"), original);

  const invalid = wrap(memoryFileStore({ [file]: Buffer.from(original) }), {});
  assert.throws(() => {
    commitOperationalFile(file, "{", invalid, validate, { backup: false });
  }, /persistence_temp_invalid/);
  assert.equal(invalid.read(file).toString("utf8"), original);
  assert.equal(
    invalid.list(path.dirname(file)).some((name) => name.endsWith(".tmp")),
    false,
  );

  const backupStore = wrap(memoryFileStore({ [file]: Buffer.from(original) }), {
    failWrite: (candidate) => candidate.endsWith(".bak"),
  });
  assert.throws(() => {
    commitOperationalFile(file, original, backupStore, validate, { backup: true });
  }, /persistence_backup_failed/);
  assert.equal(backupStore.read(file).toString("utf8"), original);
  assert.equal(backupStore.exists(`${file}.bak`), false);

  let replacements = 0;
  const replaceStore = wrap(memoryFileStore({ [file]: Buffer.from(original) }), {
    failRename: (_from, to) => {
      if (to !== file) {
        return false;
      }
      replacements += 1;
      return replacements === 1;
    },
  });
  assert.throws(() => {
    commitOperationalFile(file, original, replaceStore, validate, { backup: false });
  }, /persistence_replace_failed/);
  assert.equal(replaceStore.read(file).toString("utf8"), original);

  const cleanup = wrap(memoryFileStore({ [file]: Buffer.from(original) }), {
    failRemove: (candidate) => candidate.endsWith(".holding"),
  });
  assert.throws(() => {
    commitOperationalFile(file, original, cleanup, validate, { backup: false });
  }, /persistence_committed_cleanup_failed/);
  assert.equal(cleanup.read(file).toString("utf8"), original);

  const occupied = memoryFileStore({
    [file]: Buffer.from(original),
    [`${file}.bak`]: Buffer.from("keep-me"),
  });
  assert.throws(() => {
    commitOperationalFile(file, original, occupied, validate, { backup: true });
  }, /persistence_backup_exists/);
  assert.equal(occupied.read(`${file}.bak`).toString("utf8"), "keep-me");
});

test("recovery refuses ambiguous copies and can restore a backup explicitly", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m0033-recover-"));
  const target = path.join(directory, "state.json");
  const first = envelope();
  writeFileSync(target, first);
  writeFileSync(`${target}.999.tmp`, "{partial");
  const kept = diagnosePersistence(target, nodeFileStore(), validate);
  assert.equal(kept.action, "blocked");
  assert.equal(readFileSync(`${target}.999.tmp`, "utf8"), "{partial");
  assert.equal(readFileSync(target, "utf8"), first);

  const backup = envelope();
  const store = memoryFileStore({ [`${file}.bak`]: Buffer.from(backup) });
  const missing = diagnosePersistence(file, store, validate);
  assert.equal(missing.action, "blocked");
  assert.equal(missing.code, "backup_available");
  restoreFromBackup(file, store, validate);
  assert.equal(diagnosePersistence(file, store, validate).action, "load");

  const corrupt = memoryFileStore({
    [file]: Buffer.from(backup),
    [`${file}.bak`]: Buffer.from("{"),
  });
  const corruptDiagnosis = diagnosePersistence(file, corrupt, validate);
  assert.equal(corruptDiagnosis.action, "blocked");
  assert.equal(corruptDiagnosis.code, "corrupt_backup");

  const other = envelope({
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
  const mismatch = memoryFileStore({
    [file]: Buffer.from(first),
    [`${file}.bak`]: Buffer.from(other),
  });
  const differed = diagnosePersistence(file, mismatch, validate);
  assert.equal(differed.action, "blocked");
  assert.equal(differed.code, "backup_mismatch");
  assert.equal(mismatch.read(file).toString("utf8"), first);
});

test("a failed disk write does not return applied and a retry commits once", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m0033-retry-"));
  const target = path.join(directory, "state.json");
  let fail = true;
  const operator = createLocalTestExecutionContext({
    actorId: "actr_operator01",
    actorType: "human",
    tenantId: tenant,
    siteId: null,
    permissions: permissionsForRole("study_operator") ?? [],
    correlationId: "cor_persist003",
  });
  const failing = new TransactionalDatabase(emptyOperationalState(), () => {
    if (fail) {
      throw new Error("disk");
    }
  });
  const guarded = new OperationalService(failing, clock);
  await assert.rejects(() =>
    guarded.createStudy(operator, { code: "study-alpha", idempotencyKey: "idem_retry0001" }),
  );
  fail = false;
  const created = await guarded.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_retry0001",
  });
  assert.equal(created.outcome, "applied");
  const replay = await guarded.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_retry0001",
  });
  assert.equal(replay.outcome, "duplicate");
  assert.equal(replay.value.id, created.value.id);
  const hidden = await guarded.createStudy(
    createLocalTestExecutionContext({
      actorId: "actr_reader0001",
      actorType: "human",
      tenantId: tenant,
      siteId: null,
      permissions: permissionsForRole("study_reader") ?? [],
      correlationId: "cor_persist003",
    }),
    { code: "study-alpha", idempotencyKey: "idem_retry0001" },
  );
  assert.equal(hidden.outcome, "denied");
  assert.equal("value" in hidden, false);

  const windows = new OperationalService(openJsonDatabase(target), clock);
  const second = await windows.createStudy(operator, {
    code: "study-beta",
    idempotencyKey: "idem_retry0002",
  });
  assert.equal(second.outcome, "applied");
  const again = new OperationalService(openJsonDatabase(target), clock);
  const overview = await again.getStudyOverview(operator, second.value.id);
  assert.equal(overview.outcome, "applied");
});

test("audit chain rejects edits and still accepts a historical target", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m0033-audit-"));
  const target = path.join(directory, "state.json");
  const operator = createLocalTestExecutionContext({
    actorId: "actr_operator01",
    actorType: "human",
    tenantId: tenant,
    siteId: null,
    permissions: permissionsForRole("study_operator") ?? [],
    correlationId: "cor_audit0003",
  });
  const service = new OperationalService(openJsonDatabase(target), clock);
  const created = await service.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_chain0001",
  });
  assert.equal(created.outcome, "applied");
  const second = await service.createStudy(operator, {
    code: "study-beta",
    idempotencyKey: "idem_chain0002",
  });
  assert.equal(second.outcome, "applied");
  const snapshot = readOperationalFile(readFileSync(target, "utf8"));
  const modified = structuredClone(snapshot);
  const event = modified.audits[0];
  assert.ok(event);
  modified.audits[0] = { ...event, reasonCode: "code_changed" };
  assert.equal(validateOperationalState(modified).ok, false);
  const missing = structuredClone(snapshot);
  missing.audits = [];
  assert.equal(validateOperationalState(missing).ok, false);
  const reordered = structuredClone(snapshot);
  reordered.audits.reverse();
  assert.equal(validateOperationalState(reordered).ok, false);
  const historical = emptyOperationalState();
  const orphan = createAuditEvent({
    eventId: "evt_000000000004",
    tenantId: tenant,
    siteId: null,
    actorId: "actr_operator01",
    commandId: "cmd_000000000004",
    operation: "study_create",
    targetEntity: "stdy_000000000099",
    previousVersion: null,
    resultingVersion: 1,
    outcome: "applied",
    reasonCode: "outcome_applied",
    timestamp: "2026-12-08T16:00:00Z",
  });
  assert.equal(orphan.ok, true);
  historical.audits = [orphan.value];
  historical.auditIntegrity = extendAuditChain(historical.auditIntegrity, [], orphan.value);
  historical.sequences = { evt: 4 };
  assert.equal(validateOperationalState(historical).ok, true);
  const broken = structuredClone(historical);
  const link = broken.auditIntegrity.entries[0];
  assert.ok(link);
  broken.auditIntegrity.entries[0] = { ...link, previousHash: "0".repeat(64) };
  assert.equal(validateOperationalState(broken).ok, false);
  assert.notEqual(hashAuditEvent(link.previousHash, orphan.value), "0".repeat(64));
});

function wrap(
  store: FileStore & {
    read: FileStore["read"];
    exists: FileStore["exists"];
    list: FileStore["list"];
  },
  faults: {
    failWrite?: (filePath: string) => boolean;
    failRename?: (from: string, to: string) => boolean;
    failRemove?: (filePath: string) => boolean;
  },
): FileStore & { read: FileStore["read"]; exists: FileStore["exists"]; list: FileStore["list"] } {
  return {
    ...store,
    write: (filePath, data) => {
      if (faults.failWrite?.(filePath) === true) {
        throw new Error("injected_write");
      }
      store.write(filePath, data);
    },
    rename: (from, to) => {
      if (faults.failRename?.(from, to) === true) {
        throw new Error("injected_rename");
      }
      store.rename(from, to);
    },
    remove: (filePath) => {
      if (faults.failRemove?.(filePath) === true) {
        throw new Error("injected_remove");
      }
      store.remove(filePath);
    },
  };
}
