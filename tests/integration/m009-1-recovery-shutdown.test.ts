import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { permissionsForRole, type AuditEvent } from "@trialrelay/domain";
import {
  createLocalTestExecutionContext,
  hashAuditEvent,
  OperationalService,
  type TrustedExecutionContext,
} from "@trialrelay/application";
import {
  backupSqliteDatabase,
  inspectSqliteDatabase,
  openSqliteDatabase,
  restoreSqliteDatabase,
  validateSqliteDatabase,
  type SqliteBackupResult,
  type SqliteRestoreResult,
} from "@trialrelay/infrastructure";
import { DatabaseSync } from "node:sqlite";

const AUDIT_SQL = `event_id AS eventId, tenant_id AS tenantId, site_id AS siteId, actor_id AS actorId,
  command_id AS commandId, operation, target_entity AS targetEntity,
  previous_version AS previousVersion, resulting_version AS resultingVersion,
  outcome, reason_code AS reasonCode, timestamp`;

const worker = fileURLToPath(new URL("./m009-1-shutdown-worker.ts", import.meta.url));
const crashWorker = fileURLToPath(new URL("./sqlite-race-worker.ts", import.meta.url));
const tenant = "tnt_m0091tenant1";

function directory(): string {
  return mkdtempSync(path.join(tmpdir(), "trialrelay-m0091-"));
}

function actor(): TrustedExecutionContext {
  const permissions = permissionsForRole("study_operator");
  if (permissions === null) {
    throw new Error("missing role");
  }
  return createLocalTestExecutionContext({
    actorId: "actr_operator01",
    actorType: "human",
    tenantId: tenant,
    siteId: null,
    permissions,
    correlationId: "cor_m0091test001",
  });
}

function studyCount(result: { outcome: string; value?: readonly unknown[] }): number {
  if (result.outcome !== "applied" || result.value === undefined) {
    throw new Error(result.outcome);
  }
  return result.value.length;
}

function failedCode(result: SqliteRestoreResult): string {
  if (result.outcome !== "failed") {
    throw new Error(result.outcome);
  }
  return result.code;
}

function backupCode(result: SqliteBackupResult): string {
  if (result.outcome !== "failed") {
    throw new Error(result.outcome);
  }
  return result.code;
}

function promoted(result: SqliteBackupResult): number {
  if (result.outcome !== "promoted") {
    throw new Error(result.code);
  }
  return result.pages;
}

async function seedStudy(file: string, code: string, key: string): Promise<void> {
  const database = openSqliteDatabase(file);
  const created = await new OperationalService(database).createStudy(actor(), {
    code,
    idempotencyKey: key,
  });
  assert.equal(created.outcome, "applied");
  database.close();
}

test("restore accepts a validated backup and rejects a second copy of the same records only after install", async () => {
  const dir = directory();
  const file = path.join(dir, "operational.sqlite");
  await seedStudy(file, "m0091-aurora", "idem_m0091bak0001");
  const backupPath = path.join(dir, "backup.sqlite");
  const backupStarted = performance.now();
  const pages = promoted(await backupSqliteDatabase(file, backupPath));
  const backupMs = performance.now() - backupStarted;
  assert.ok(pages > 0);
  const validateStarted = performance.now();
  assert.equal(validateSqliteDatabase(backupPath), null);
  const validateMs = performance.now() - validateStarted;
  const database = openSqliteDatabase(file);
  const second = await new OperationalService(database).createStudy(actor(), {
    code: "m0091-beacon",
    idempotencyKey: "idem_m0091bak0002",
  });
  assert.equal(second.outcome, "applied");
  database.close();
  const restored = path.join(dir, "restored.sqlite");
  const restoreStarted = performance.now();
  assert.equal((await restoreSqliteDatabase(backupPath, restored)).outcome, "restored");
  const restoreMs = performance.now() - restoreStarted;
  const snapshot = inspectSqliteDatabase(restored);
  assert.equal(snapshot.studies, 1);
  assert.equal(snapshot.idempotency, 1);
  assert.equal(snapshot.audits, 1);
  assert.equal(snapshot.schemaVersion, 2);
  assert.equal(snapshot.auditChainOk, true);
  assert.equal(snapshot.foreignKeyViolations, 0);
  assert.equal(snapshot.integrity, "ok");
  assert.equal(inspectSqliteDatabase(file).studies, 2);
  console.log(
    `m009.1 measure backup_ms=${backupMs.toFixed(1)} validate_ms=${validateMs.toFixed(1)} restore_ms=${restoreMs.toFixed(1)} backup_bytes=${String(statSync(backupPath).size)} heap_bytes=${String(process.memoryUsage().heapUsed)}`,
  );
});

test("restore rejects schema, tables, foreign keys, and audit defects without changing the destination", async () => {
  const dir = directory();
  const file = path.join(dir, "operational.sqlite");
  await seedStudy(file, "m0091-aurora", "idem_m0091bak0001");
  const backupPath = path.join(dir, "backup.sqlite");
  promoted(await backupSqliteDatabase(file, backupPath));
  const before = readFileSync(file);

  const unsupported = path.join(dir, "unsupported.sqlite");
  copyFileSync(backupPath, unsupported);
  const versionDb = new DatabaseSync(unsupported);
  versionDb.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (3, ?)").run("x");
  versionDb.close();
  assert.equal(failedCode(await restoreSqliteDatabase(unsupported, file)), "unsupported_schema");
  assert.deepEqual(readFileSync(file), before);
  const still = new DatabaseSync(unsupported);
  const planted = still.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as {
    version: number;
  };
  assert.equal(planted.version, 3);
  still.close();

  const empty = path.join(dir, "empty.sqlite");
  const blank = new DatabaseSync(empty);
  blank.close();
  assert.equal(failedCode(await restoreSqliteDatabase(empty, file)), "invalid_backup");

  const brokenLinks = path.join(dir, "links.sqlite");
  copyFileSync(backupPath, brokenLinks);
  const linkDb = new DatabaseSync(brokenLinks);
  linkDb.exec("DELETE FROM audit_links");
  linkDb.close();
  assert.equal(failedCode(await restoreSqliteDatabase(brokenLinks, file)), "invalid_audit_chain");

  const missingMeta = path.join(dir, "meta.sqlite");
  copyFileSync(backupPath, missingMeta);
  const metaDb = new DatabaseSync(missingMeta);
  metaDb.exec("DELETE FROM audit_meta");
  metaDb.close();
  assert.equal(failedCode(await restoreSqliteDatabase(missingMeta, file)), "invalid_audit_chain");

  const otherAlgorithm = path.join(dir, "algorithm.sqlite");
  copyFileSync(backupPath, otherAlgorithm);
  const algorithmDb = new DatabaseSync(otherAlgorithm);
  algorithmDb.prepare("UPDATE audit_meta SET algorithm = 'md5'").run();
  algorithmDb.close();
  assert.equal(
    failedCode(await restoreSqliteDatabase(otherAlgorithm, file)),
    "invalid_audit_chain",
  );

  const tampered = path.join(dir, "tampered.sqlite");
  copyFileSync(backupPath, tampered);
  const tamperDb = new DatabaseSync(tampered);
  tamperDb.prepare("UPDATE audits SET outcome = 'denied' WHERE position = 1").run();
  tamperDb.close();
  assert.equal(failedCode(await restoreSqliteDatabase(tampered, file)), "invalid_audit_chain");

  const rewritten = path.join(dir, "rewritten.sqlite");
  copyFileSync(backupPath, rewritten);
  const rewriteDb = new DatabaseSync(rewritten);
  const event = rewriteDb
    .prepare(`SELECT ${AUDIT_SQL} FROM audits WHERE position = 1`)
    .get() as AuditEvent;
  const link = rewriteDb
    .prepare("SELECT previous_hash AS previousHash FROM audit_links WHERE position = 1")
    .get() as { previousHash: string };
  const forged: AuditEvent = { ...event, outcome: "denied" };
  const hash = hashAuditEvent(link.previousHash, forged);
  rewriteDb.prepare("UPDATE audits SET outcome = 'denied' WHERE position = 1").run();
  rewriteDb.prepare("UPDATE audit_links SET hash = ? WHERE position = 1").run(hash);
  rewriteDb.close();
  const rewrittenRestore = path.join(dir, "rewritten-out.sqlite");
  assert.equal((await restoreSqliteDatabase(rewritten, rewrittenRestore)).outcome, "restored");
  const rewrittenDb = new DatabaseSync(rewrittenRestore);
  const outcome = rewrittenDb.prepare("SELECT outcome FROM audits WHERE position = 1").get() as {
    outcome: string;
  };
  rewrittenDb.close();
  assert.equal(outcome.outcome, "denied");
  assert.equal(inspectSqliteDatabase(rewrittenRestore).auditChainOk, true);

  const crossed = path.join(dir, "crossed.sqlite");
  copyFileSync(backupPath, crossed);
  const crossDb = new DatabaseSync(crossed);
  crossDb.exec("PRAGMA foreign_keys = OFF");
  crossDb
    .prepare(
      `INSERT INTO sites (id, tenant_id, study_id, code, status, version)
       VALUES ('site_m0091fk00001', ?, 'stdy_missing000001', 'north', 'registered', 1)`,
    )
    .run(tenant);
  crossDb.close();
  assert.equal(failedCode(await restoreSqliteDatabase(crossed, file)), "foreign_key_violation");
  assert.deepEqual(readFileSync(file), before);

  const damaged = path.join(dir, "damaged.sqlite");
  writeFileSync(damaged, readFileSync(backupPath).subarray(0, 500));
  assert.equal(validateSqliteDatabase(damaged), "integrity_failed");
  assert.deepEqual(readFileSync(file), before);
});

test("failed staging, replacement, and cleanup leave a recoverable destination", async () => {
  const dir = directory();
  const file = path.join(dir, "operational.sqlite");
  await seedStudy(file, "m0091-aurora", "idem_m0091bak0001");
  const backupPath = path.join(dir, "backup.sqlite");
  promoted(await backupSqliteDatabase(file, backupPath));
  const before = readFileSync(file);

  assert.equal(
    failedCode(await restoreSqliteDatabase(backupPath, file, { failStaging: true })),
    "staging_failed",
  );
  assert.deepEqual(readFileSync(file), before);
  assert.equal(
    (await restoreSqliteDatabase(backupPath, path.join(dir, "second.sqlite"))).outcome,
    "restored",
  );

  const stale = `${file}.tr-staging-stale`;
  writeFileSync(stale, "stale");
  assert.equal(failedCode(await restoreSqliteDatabase(backupPath, file)), "recovery_required");
  assert.equal(readFileSync(stale).toString("utf8"), "stale");
  assert.deepEqual(readFileSync(file), before);
  assert.equal(failedCode(await restoreSqliteDatabase(backupPath, file)), "recovery_required");

  const lockedDir = directory();
  const locked = path.join(lockedDir, "operational.sqlite");
  copyFileSync(file, locked);
  const handle = new DatabaseSync(locked);
  const lockedResult = await restoreSqliteDatabase(backupPath, locked);
  handle.close();
  if (process.platform === "win32") {
    assert.equal(failedCode(lockedResult), "replacement_failed");
    assert.equal(inspectSqliteDatabase(locked).studies, 1);
  } else {
    assert.equal(lockedResult.outcome, "restored");
    assert.equal(validateSqliteDatabase(locked), null);
  }
  const replaceFile = path.join(directory(), "operational.sqlite");
  copyFileSync(file, replaceFile);
  const beforeReplace = readFileSync(replaceFile);
  assert.equal(
    failedCode(await restoreSqliteDatabase(backupPath, replaceFile, { failReplace: true })),
    "replacement_failed",
  );
  assert.deepEqual(readFileSync(replaceFile), beforeReplace);

  const cleanupDir = directory();
  const cleanupFile = path.join(cleanupDir, "operational.sqlite");
  await seedStudy(cleanupFile, "m0091-aurora", "idem_m0091bak0001");
  const extra = openSqliteDatabase(cleanupFile);
  const added = await new OperationalService(extra).createStudy(actor(), {
    code: "m0091-beacon",
    idempotencyKey: "idem_m0091bak0002",
  });
  assert.equal(added.outcome, "applied");
  extra.close();
  const cleanupBackup = path.join(cleanupDir, "backup.sqlite");
  copyFileSync(backupPath, cleanupBackup);
  const cleanup = await restoreSqliteDatabase(cleanupBackup, cleanupFile, { failCleanup: true });
  assert.equal(failedCode(cleanup), "cleanup_failed");
  assert.equal(inspectSqliteDatabase(cleanupFile).studies, 1);
  assert.equal(inspectSqliteDatabase(`${cleanupFile}.tr-holding`).studies, 2);
  assert.throws(() => openSqliteDatabase(cleanupFile), /sqlite_recovery_required/);

  const postDir = directory();
  const postFile = path.join(postDir, "operational.sqlite");
  copyFileSync(file, postFile);
  const posted = await restoreSqliteDatabase(backupPath, postFile, { failPostInstall: true });
  assert.equal(failedCode(posted), "post_install_failed");
  assert.equal(inspectSqliteDatabase(postFile).studies, 1);
  assert.throws(() => openSqliteDatabase(postFile), /sqlite_recovery_required/);
  assert.equal(validateSqliteDatabase(backupPath), null);
});

test("an interrupted install is visible on the next open and is not deleted", async () => {
  const dir = directory();
  const file = path.join(dir, "operational.sqlite");
  await seedStudy(file, "m0091-aurora", "idem_m0091bak0001");
  copyFileSync(file, `${file}.tr-holding`);
  writeFileSync(`${file}.tr-installing`, "restore\n");
  const removed = path.join(dir, "removed.sqlite");
  copyFileSync(file, removed);
  writeFileSync(file, "");
  assert.throws(() => openSqliteDatabase(file), /sqlite_recovery_required/);
  assert.equal(inspectSqliteDatabase(`${file}.tr-holding`).studies, 1);
  assert.equal(inspectSqliteDatabase(removed).studies, 1);
});

test("an online backup remains valid while the caller connection stays open", async () => {
  const dir = directory();
  const file = path.join(dir, "operational.sqlite");
  const database = openSqliteDatabase(file);
  const service = new OperationalService(database);
  const first = await service.createStudy(actor(), {
    code: "m0091-aurora",
    idempotencyKey: "idem_m0091onl0001",
  });
  assert.equal(first.outcome, "applied");
  const backupPath = path.join(dir, "backup.sqlite");
  const saving = backupSqliteDatabase(file, backupPath);
  const second = await service.createStudy(actor(), {
    code: "m0091-beacon",
    idempotencyKey: "idem_m0091onl0002",
  });
  assert.equal(second.outcome, "applied");
  promoted(await saving);
  assert.equal(validateSqliteDatabase(backupPath), null);
  assert.equal(database.connectionState(), "open");
  database.close();
});

test("a failed backup keeps the previous backup and closes the source connection", async () => {
  const dir = directory();
  const file = path.join(dir, "operational.sqlite");
  await seedStudy(file, "m0091-aurora", "idem_m0091bak0001");
  const backupPath = path.join(dir, "backup.sqlite");
  promoted(await backupSqliteDatabase(file, backupPath));
  const richer = path.join(dir, "richer.sqlite");
  copyFileSync(file, richer);
  const extra = openSqliteDatabase(richer);
  const added = await new OperationalService(extra).createStudy(actor(), {
    code: "m0091-beacon",
    idempotencyKey: "idem_m0091bak0002",
  });
  assert.equal(added.outcome, "applied");
  extra.close();
  const failed = await backupSqliteDatabase(richer, backupPath, { failProgress: true });
  assert.equal(backupCode(failed), "backup_failed");
  assert.equal(inspectSqliteDatabase(backupPath).studies, 1);
  const reopened = openSqliteDatabase(richer);
  assert.equal(reopened.connectionState(), "open");
  reopened.close();
});

test("graceful shutdown drains accepted work and rejects work that arrives after it starts", async () => {
  const file = path.join(directory(), "operational.sqlite");
  const database = openSqliteDatabase(file);
  let release = (): void => undefined;
  const accepted = database.transact(async (tx) => {
    tx.insertStudy({
      id: "stdy_m0091hold0001",
      tenantId: tenant,
      code: "m0091-hold",
      status: "active",
      version: 1,
      createdBy: "actr_operator01",
    });
    await new Promise<void>((done) => {
      release = done;
    });
  });
  const queued = database.transact((tx) => {
    tx.insertStudy({
      id: "stdy_m0091que00001",
      tenantId: tenant,
      code: "m0091-queue",
      status: "active",
      version: 1,
      createdBy: "actr_operator01",
    });
  });
  const idleStarted = performance.now();
  const early = database.closeGracefully(40);
  const earlyResult = await early;
  const heldMs = performance.now() - idleStarted;
  assert.equal(earlyResult.outcome, "drain_timeout");
  assert.equal(database.connectionState(), "closing");
  await assert.rejects(() => database.transact(() => undefined), /sqlite_shutting_down/);
  const again = database.closeGracefully();
  release();
  await accepted;
  await queued;
  const releaseStarted = performance.now();
  const finished = await database.shutdownFinished();
  const afterReleaseMs = performance.now() - releaseStarted;
  assert.equal(finished.outcome, "closed");
  assert.equal((await again).outcome, "closed");
  assert.equal(database.connectionState(), "closed");
  assert.equal((await database.closeGracefully()).outcome, "already_closed");
  database.close();
  const reopened = openSqliteDatabase(file);
  const listed = await new OperationalService(reopened).listStudies(actor());
  assert.equal(studyCount(listed), 2);
  const idle = openSqliteDatabase(path.join(directory(), "idle.sqlite"));
  const idleStart = performance.now();
  assert.equal((await idle.closeGracefully()).outcome, "closed");
  const idleMs = performance.now() - idleStart;
  console.log(
    `m009.1 measure shutdown_held_ms=${heldMs.toFixed(1)} shutdown_after_release_ms=${afterReleaseMs.toFixed(1)} shutdown_idle_ms=${idleMs.toFixed(1)}`,
  );
  reopened.close();
});

test("drain failures keep an explicit connection state", async () => {
  const rejectedFile = path.join(directory(), "operational.sqlite");
  const rejectedDb = openSqliteDatabase(rejectedFile);
  const rejectedWork = rejectedDb.transact(() => {
    throw new Error("work_failed");
  });
  const rejectedShutdown = rejectedDb.closeGracefully();
  await assert.rejects(rejectedWork, /work_failed/);
  assert.equal((await rejectedShutdown).outcome, "closed");

  const commitFile = path.join(directory(), "operational.sqlite");
  const commitDb = openSqliteDatabase(commitFile);
  commitDb.setFaults({ failCommit: "before" });
  const commitWork = commitDb.transact((tx) => {
    tx.insertStudy({
      id: "stdy_m0091cmt00001",
      tenantId: tenant,
      code: "m0091-commit",
      status: "active",
      version: 1,
      createdBy: "actr_operator01",
    });
  });
  const commitShutdown = commitDb.closeGracefully();
  await assert.rejects(commitWork, /sqlite_commit_failed/);
  assert.equal((await commitShutdown).outcome, "closed");
  const commitReopened = openSqliteDatabase(commitFile);
  const commitListed = await new OperationalService(commitReopened).listStudies(actor());
  assert.equal(studyCount(commitListed), 0);
  commitReopened.close();

  const rollbackFile = path.join(directory(), "operational.sqlite");
  const rollbackDb = openSqliteDatabase(rollbackFile);
  rollbackDb.setFaults({ failBeforeCommit: true, failRollback: true });
  const rollbackWork = rollbackDb.transact((tx) => {
    tx.insertStudy({
      id: "stdy_m0091rb000001",
      tenantId: tenant,
      code: "m0091-rollback",
      status: "active",
      version: 1,
      createdBy: "actr_operator01",
    });
  });
  const rollbackShutdown = rollbackDb.closeGracefully();
  await assert.rejects(rollbackWork, /sqlite_rollback_failed/);
  assert.equal((await rollbackShutdown).outcome, "unusable");
  assert.equal(rollbackDb.connectionState(), "unusable");
  await assert.rejects(() => rollbackDb.transact(() => undefined), /sqlite_connection_unusable/);
  rollbackDb.close();
  const rollbackReopened = openSqliteDatabase(rollbackFile);
  const rollbackListed = await new OperationalService(rollbackReopened).listStudies(actor());
  assert.equal(studyCount(rollbackListed), 0);
  rollbackReopened.close();
});

test("a child process can shut down cleanly, and a kill before commit does not", async () => {
  const dir = directory();
  const file = path.join(dir, "operational.sqlite");
  const prepared = openSqliteDatabase(file);
  prepared.close();
  const graceful = await run(worker, file);
  assert.equal(graceful.code, 0);
  const body = JSON.parse(graceful.out) as { study: string; shutdown: string };
  assert.equal(body.study, "applied");
  assert.equal(body.shutdown, "closed");
  const snapshot = inspectSqliteDatabase(file);
  assert.equal(snapshot.studies, 1);
  assert.equal(snapshot.idempotency, 1);
  assert.equal(snapshot.audits, 1);
  assert.equal(snapshot.integrity, "ok");
  assert.equal(snapshot.schemaVersion, 2);
  assert.equal(snapshot.auditChainOk, true);
  const restarted = openSqliteDatabase(file);
  const listed = await new OperationalService(restarted).listStudies(actor());
  assert.equal(studyCount(listed), 1);
  restarted.close();

  const crashed = path.join(dir, "crashed.sqlite");
  const schema = openSqliteDatabase(crashed);
  schema.close();
  const killed = await run(crashWorker, crashed, "crash-open");
  assert.equal(killed.code, 1);
  const afterKill = inspectSqliteDatabase(crashed);
  assert.equal(afterKill.studies, 0);
  assert.equal(afterKill.integrity, "ok");
  assert.equal(afterKill.schemaVersion, 2);
  const restartedCrash = openSqliteDatabase(crashed);
  restartedCrash.close();
});

function run(
  script: string,
  file: string,
  operation = "graceful",
): Promise<{ code: number; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--experimental-strip-types",
        script,
        JSON.stringify({
          file,
          operation,
          actorId: "actr_operator01",
          tenantId: tenant,
          siteId: null,
          permissions: [],
          body: {},
        }),
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      resolve({ code: code ?? -1, out: code === 0 ? out : err || out });
    });
  });
}
