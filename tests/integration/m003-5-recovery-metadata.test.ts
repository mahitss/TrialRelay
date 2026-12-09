import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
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
const clock: Clock = { now: () => "2026-12-09T00:00:00Z" };
const file = path.join("mem", "state.json");

function validate(raw: string): void {
  readOperationalFile(raw);
}

function envelope(): string {
  return JSON.stringify({ schemaVersion: 1, validatorVersion: 1, state: emptyOperationalState() });
}

function other(): string {
  return JSON.stringify({
    schemaVersion: 1,
    validatorVersion: 1,
    state: {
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
    },
  });
}

function digest(raw: string): string {
  return createHash("sha256").update(Buffer.from(raw, "utf8")).digest("hex");
}

function diagnosis(files: Record<string, string | Buffer>) {
  const encoded = Object.fromEntries(
    Object.entries(files).map(([key, value]) => [
      key,
      Buffer.isBuffer(value) ? value : Buffer.from(value),
    ]),
  );
  return diagnosePersistence(file, memoryFileStore(encoded), validate);
}

test("commit markers fail closed instead of selecting a destination", () => {
  const raw = envelope();
  const alternate = other();
  assert.equal(diagnosis({ [file]: raw }).action, "load");
  assert.equal(diagnosis({ [file]: raw, [`${file}.commit`]: digest(raw) }).action, "load");

  const mismatch = diagnosis({
    [file]: raw,
    [`${file}.commit`]: digest(alternate),
    [`${file}.holding`]: alternate,
  });
  assert.equal(mismatch.action, "blocked");
  assert.equal(mismatch.code, "commit_marker_mismatch");
  const store = memoryFileStore({
    [file]: Buffer.from(raw),
    [`${file}.commit`]: Buffer.from(digest(alternate)),
    [`${file}.holding`]: Buffer.from(alternate),
  });
  diagnosePersistence(file, store, validate);
  assert.equal(store.read(`${file}.holding`).toString("utf8"), alternate);

  const malformed = diagnosis({ [file]: raw, [`${file}.commit`]: "not-a-digest" });
  assert.equal(malformed.action, "blocked");
  assert.equal(malformed.code, "commit_marker_malformed");
  const orphan = diagnosis({ [`${file}.commit`]: digest(raw), [`${file}.holding`]: raw });
  assert.equal(orphan.action, "blocked");
  assert.equal(orphan.code, "commit_marker_orphaned");
  const invalidDestination = diagnosis({ [file]: "{", [`${file}.commit`]: digest(raw) });
  assert.equal(invalidDestination.action, "blocked");
  assert.equal(invalidDestination.code, "commit_state_ambiguous");
  const tempConflict = diagnosis({
    [file]: raw,
    [`${file}.commit`]: digest(raw),
    [`${file}.111.tmp`]: alternate,
  });
  assert.equal(tempConflict.action, "blocked");
  assert.equal(tempConflict.code, "recovery_candidate_conflict");
  const restoreConflict = diagnosis({
    [file]: raw,
    [`${file}.commit`]: digest(raw),
    [`${file}.restore`]: alternate,
  });
  assert.equal(restoreConflict.action, "blocked");
  assert.equal(restoreConflict.code, "recovery_candidate_conflict");
});

test("directory listing failures do not look like an empty directory", () => {
  const store = memoryFileStore({ [file]: Buffer.from(envelope()) });
  const blind: FileStore = {
    ...store,
    list: () => {
      throw new Error("injected_list");
    },
  };
  const found = diagnosePersistence(file, blind, validate);
  assert.equal(found.action, "blocked");
  assert.equal(found.code, "recovery_candidate_listing_failed");
  assert.throws(() => {
    restoreFromBackup(file, blind, validate);
  }, /recovery_candidate_listing_failed/);
});

test("backup restoration uses the commit protocol and keeps the backup", () => {
  const backup = other();
  const corrupt = "{";
  const store = memoryFileStore({
    [file]: Buffer.from(corrupt),
    [`${file}.bak`]: Buffer.from(backup),
  });
  restoreFromBackup(file, store, validate);
  assert.equal(store.read(file).toString("utf8"), backup);
  assert.equal(store.read(`${file}.bak`).toString("utf8"), backup);
  assert.equal(store.exists(`${file}.holding`), false);
  const reopened = diagnosePersistence(file, store, validate);
  assert.equal(reopened.action, "load");
  assert.equal(reopened.raw, backup);

  const blocked = memoryFileStore({
    [`${file}.bak`]: Buffer.from("{"),
  });
  assert.throws(() => {
    restoreFromBackup(file, blocked, validate);
  }, /backup_restore_validation_failed/);
  const conflict = memoryFileStore({
    [`${file}.bak`]: Buffer.from(backup),
    [`${file}.holding`]: Buffer.from(envelope()),
  });
  assert.throws(() => {
    restoreFromBackup(file, conflict, validate);
  }, /backup_restore_conflict/);
  assert.equal(conflict.read(`${file}.bak`).toString("utf8"), backup);
  assert.equal(conflict.read(`${file}.holding`).toString("utf8"), envelope());
});

test("a failed staged restore does not damage the previous destination", () => {
  const previous = "{";
  const backup = envelope();
  const writing = memoryFileStore({
    [file]: Buffer.from(previous),
    [`${file}.bak`]: Buffer.from(backup),
  });
  const failWrite: FileStore = {
    ...writing,
    write: (filePath, data) => {
      if (filePath.endsWith(".tmp")) {
        throw new Error("injected_write");
      }
      writing.write(filePath, data);
    },
  };
  assert.throws(() => {
    restoreFromBackup(file, failWrite, validate);
  }, /backup_restore_commit_failed/);
  assert.equal(writing.read(file).toString("utf8"), previous);
  assert.equal(writing.read(`${file}.bak`).toString("utf8"), backup);
});

test("committed cleanup failure stays retry-safe", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m0035-"));
  const target = path.join(directory, "state.json");
  const store = memoryFileStore();
  let removals = 0;
  const failing: FileStore = {
    ...store,
    remove: (filePath) => {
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
    correlationId: "cor_recover005",
  });
  const service = new OperationalService(database, clock);
  const created = await service.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_recover001",
  });
  assert.equal(created.outcome, "applied");
  await assert.rejects(
    () => service.createStudy(operator, { code: "study-beta", idempotencyKey: "idem_recover002" }),
    (error: unknown) => error instanceof PersistenceCommittedError,
  );
  const retry = await service.createStudy(operator, {
    code: "study-beta",
    idempotencyKey: "idem_recover002",
  });
  assert.equal(retry.outcome, "duplicate");
  const reader = createLocalTestExecutionContext({
    actorId: "actr_reader0001",
    actorType: "human",
    tenantId: tenant,
    siteId: null,
    permissions: permissionsForRole("study_reader") ?? [],
    correlationId: "cor_recover005",
  });
  const hidden = await service.createStudy(reader, {
    code: "study-beta",
    idempotencyKey: "idem_recover002",
  });
  assert.equal(hidden.outcome, "denied");
  assert.equal("value" in hidden, false);
  const windows = nodeFileStore();
  commitOperationalFile(path.join(directory, "win.json"), envelope(), windows, validate, {
    backup: false,
  });
  const winBackup = path.join(directory, "win.json");
  windows.write(`${winBackup}.bak`, Buffer.from(other()));
  windows.remove(winBackup);
  restoreFromBackup(winBackup, windows, validate);
  assert.equal(readFileSync(winBackup, "utf8"), other());
  assert.equal(readFileSync(`${winBackup}.bak`, "utf8"), other());
});
