import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, watch } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { permissionsForRole, type Permission } from "@trialrelay/domain";
import {
  openSqliteDatabase,
  sqliteRecoveryBlockers,
  validateSqliteDatabase,
} from "@trialrelay/infrastructure";
import { DatabaseSync } from "node:sqlite";

import { buildTemplates, tenantId, type Templates } from "./m010-3-fixtures.ts";

const worker = fileURLToPath(new URL("./m010-3-worker.ts", import.meta.url));
const rounds = 10;
const otherTenant = "tnt_m0103tenant2";

interface Counts {
  readonly studies: number;
  readonly sites: number;
  readonly audits: number;
  readonly idempotency: number;
  readonly accepted: number;
  readonly rejected: number;
  readonly activations: number;
}

interface SnapshotBody {
  readonly first: Counts;
  readonly second: Counts;
  readonly pid: number;
}

interface CommandReport {
  readonly outcome: string;
  readonly code: string | null;
  readonly hasValue: boolean;
  readonly actorId: string;
  readonly pid: number;
}

interface ExitInfo {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface Tracked {
  readonly child: ChildProcess;
  readonly ready: string;
  readonly result: string;
  readonly done: Promise<ExitInfo>;
}

interface WriterSpec {
  readonly actorId: string;
  readonly operation: "create" | "register" | "accept" | "reject" | "activate";
  readonly role: string;
  readonly siteId: string | null;
  readonly tenant?: string;
  readonly body: Record<string, unknown>;
}

let templates: Templates;

test.describe("M010.3 OS processes", { concurrency: 1 }, () => {
  test.before(async () => {
    templates = await buildTemplates(mkdtempSync(path.join(tmpdir(), "trialrelay-m0103-seed-")));
  });

  test("eight readers and one writer", { timeout: 420_000 }, async () => {
    await repeat("eight-readers-one-writer", async (round) => {
      await runReadersAndWriters({
        template: templates.study,
        readers: 8,
        writers: [
          {
            actorId: "actr_operator01",
            operation: "create",
            role: "study_operator",
            siteId: null,
            body: { code: `extra-${String(round)}`, idempotencyKey: `idem_m0103x${String(round)}` },
          },
        ],
        expectWriters(reports) {
          assert.deepEqual(tally(reports), { applied: 1 });
        },
        expectFresh(before, fresh) {
          assert.equal(fresh.studies, before.studies + 1);
          assert.equal(fresh.audits, before.audits + 1);
          assert.equal(fresh.idempotency, before.idempotency + 1);
        },
      });
    });
  });

  test("four readers and four writers", { timeout: 420_000 }, async () => {
    await repeat("four-readers-four-writers", async (round) => {
      await runReadersAndWriters({
        template: templates.study,
        readers: 4,
        writers: [0, 1, 2, 3].map((index) => siteWriter(round, index)),
        expectWriters(reports) {
          assert.deepEqual(tally(reports), { applied: 4 });
        },
        expectFresh(before, fresh) {
          assert.equal(fresh.sites, before.sites + 4);
          assert.equal(fresh.audits, before.audits + 4);
        },
      });
    });
  });

  test("eight readers and two writers", { timeout: 420_000 }, async () => {
    await repeat("eight-readers-two-writers", async (round) => {
      await runReadersAndWriters({
        template: templates.study,
        readers: 8,
        writers: [0, 1].map((index) => siteWriter(round, index)),
        expectWriters(reports) {
          assert.deepEqual(tally(reports), { applied: 2 });
        },
        expectFresh(before, fresh) {
          assert.equal(fresh.sites, before.sites + 2);
          assert.equal(fresh.audits, before.audits + 2);
        },
      });
    });
  });

  test("one long-lived reader and eight writers", { timeout: 420_000 }, async () => {
    await repeat("long-lived-reader-eight-writers", async (round) => {
      await runReadersAndWriters({
        template: templates.submitted,
        readers: 1,
        writers: reviewWriters(round, "accept"),
        expectWriters(reports) {
          assert.deepEqual(tally(reports), { applied: 1, conflict: 6, denied: 1 });
          assert.equal(
            reports.find((item) => item.outcome === "denied")?.actorId,
            "actr_operator01",
          );
        },
        expectFresh(before, fresh) {
          assert.equal(fresh.accepted, before.accepted + 1);
        },
        after(file) {
          assertEvidence(file, "accepted", templates.submittedEvidenceVersion + 1);
        },
      });
    });
  });

  test("eight processes reject one evidence version", { timeout: 420_000 }, async () => {
    await repeat("eight-same-version-rejects", async (round) => {
      await runReadersAndWriters({
        template: templates.submitted,
        readers: 1,
        writers: Array.from({ length: 8 }, (_, index) => ({
          actorId: `actr_review0${String(index + 1)}`,
          operation: "reject" as const,
          role: "evidence_reviewer",
          siteId: templates.siteId,
          body: {
            evidenceId: templates.evidenceId,
            expectedVersion: templates.submittedEvidenceVersion,
            reasonCode: "not-ready",
            idempotencyKey: `idem_m0103j${String(round)}${String(index)}`,
          },
        })),
        expectWriters(reports) {
          assert.deepEqual(tally(reports), { applied: 1, conflict: 7 });
        },
        expectFresh(before, fresh) {
          assert.equal(fresh.rejected, before.rejected + 1);
          assert.equal(fresh.accepted, before.accepted);
        },
        after(file) {
          assertEvidence(file, "rejected", templates.submittedEvidenceVersion + 1);
        },
      });
    });
  });

  test("eight processes accept one evidence version", { timeout: 420_000 }, async () => {
    await repeat("eight-evidence-accepts", async (round) => {
      await runReadersAndWriters({
        template: templates.submitted,
        readers: 2,
        writers: reviewWriters(round, "accept"),
        expectWriters(reports) {
          assert.deepEqual(tally(reports), { applied: 1, conflict: 6, denied: 1 });
        },
        expectFresh(before, fresh) {
          assert.equal(fresh.accepted, 1);
        },
        after(file) {
          assertEvidence(file, "accepted", templates.submittedEvidenceVersion + 1);
          assert.equal(countWhere(file, "idempotency", "command_type = 'evidence:accept'"), 1);
        },
      });
    });
  });

  test("eight processes activate one site", { timeout: 420_000 }, async () => {
    await repeat("eight-activations", async (round) => {
      await runReadersAndWriters({
        template: templates.accepted,
        readers: 1,
        writers: [
          ...Array.from({ length: 7 }, (_, index) => ({
            actorId: `actr_author0${String(index + 1)}`,
            operation: "activate" as const,
            role: "activation_authority",
            siteId: templates.siteId,
            body: {
              siteId: templates.siteId,
              amendmentId: templates.amendmentId,
              expectedSiteVersion: templates.siteVersion,
              reasonCode: "site-ready",
              idempotencyKey: `idem_m0103v${String(round)}${String(index)}`,
            },
          })),
          {
            actorId: "actr_operator01",
            operation: "activate",
            role: "study_operator",
            siteId: null,
            body: {
              siteId: templates.siteId,
              amendmentId: templates.amendmentId,
              expectedSiteVersion: templates.siteVersion,
              reasonCode: "site-ready",
              idempotencyKey: `idem_m0103v${String(round)}x`,
            },
          },
        ],
        expectWriters(reports) {
          assert.deepEqual(tally(reports), { applied: 1, conflict: 6, denied: 1 });
          assert.equal(
            reports.find((item) => item.outcome === "denied")?.actorId,
            "actr_operator01",
          );
        },
        expectFresh(before, fresh) {
          assert.equal(fresh.activations, before.activations + 1);
        },
        after(file) {
          const db = new DatabaseSync(file);
          const site = db.prepare("SELECT status, version FROM sites").get() as {
            status: string;
            version: number;
          };
          const activations = db.prepare("SELECT COUNT(*) AS n FROM activations").get() as {
            n: number;
          };
          db.close();
          assert.equal(site.status, "activated");
          assert.equal(site.version, templates.siteVersion + 1);
          assert.equal(numberOf(activations.n), 1);
        },
      });
    });
  });

  test("eight identical creates apply once", { timeout: 420_000 }, async () => {
    await repeat("eight-identical-creates", async () => {
      const { dir, file } = emptyFile();
      await runReadersAndWriters({
        file,
        directory: dir,
        readers: 0,
        writers: Array.from({ length: 8 }, () => ({
          actorId: "actr_operator01",
          operation: "create" as const,
          role: "study_operator",
          siteId: null,
          body: { code: "same-study", idempotencyKey: "idem_m0103same01" },
        })),
        expectWriters(reports) {
          assert.deepEqual(tally(reports), { applied: 1, duplicate: 7 });
        },
        expectFresh(before, fresh) {
          assert.equal(before.studies, 0);
          assert.equal(fresh.studies, 1);
          assert.equal(fresh.idempotency, 1);
        },
      });
    });
  });

  test("the same idempotency key in two tenants applies twice", { timeout: 240_000 }, async () => {
    await repeat("tenant-idempotency", async () => {
      const { dir, file } = emptyFile();
      await runReadersAndWriters({
        file,
        directory: dir,
        readers: 0,
        writers: [
          {
            actorId: "actr_operator01",
            operation: "create",
            role: "study_operator",
            siteId: null,
            body: { code: "tenant-one", idempotencyKey: "idem_m0103share1" },
          },
          {
            actorId: "actr_operator01",
            operation: "create",
            role: "study_operator",
            siteId: null,
            tenant: otherTenant,
            body: { code: "tenant-two", idempotencyKey: "idem_m0103share1" },
          },
        ],
        expectWriters(reports) {
          assert.deepEqual(tally(reports), { applied: 2 });
        },
        expectFresh(before, fresh) {
          assert.equal(before.studies, 0);
          assert.equal(fresh.studies, 2);
          assert.equal(fresh.idempotency, 2);
        },
      });
    });
  });

  test("an uncommitted insert is invisible to another process", { timeout: 240_000 }, async () => {
    await repeat("uncommitted-invisible", async () => {
      const { dir, file } = materialize(templates.study);
      const tracked: Tracked[] = [];
      try {
        const holder = start(dir, file, {
          mode: "hold",
          readyFile: path.join(dir, "hold.ready"),
          resultFile: path.join(dir, "hold.json"),
          hold: { id: "stdy_m0103dirty01", tenantId, code: "dirty-row" },
        });
        tracked.push(holder);
        await waitForFile(holder.ready, 30_000);
        const reader = start(dir, file, {
          mode: "fresh",
          readyFile: path.join(dir, "dirty-reader.ready"),
          resultFile: path.join(dir, "dirty-reader.json"),
        });
        tracked.push(reader);
        const readerExit = await reader.done;
        assertClean([readerExit], "dirty-reader");
        const view = JSON.parse(readFileSync(reader.result, "utf8")) as SnapshotBody;
        assert.equal(view.first.studies, 1);
        release(holder.child);
        assertClean([await holder.done], "holder");
        assert.equal(inspect(file).studies, 1);
      } finally {
        await stop(tracked);
      }
    });
  });
});

function siteWriter(round: number, index: number): WriterSpec {
  return {
    actorId: "actr_registra01",
    operation: "register",
    role: "site_registrar",
    siteId: null,
    body: {
      studyId: templates.studyId,
      code: `lane-${String(round)}-${String(index)}`,
      idempotencyKey: `idem_m0103s${String(round)}${String(index)}`,
    },
  };
}

function reviewWriters(round: number, operation: "accept" | "reject"): WriterSpec[] {
  const reviewers = Array.from({ length: 7 }, (_, index) => ({
    actorId: `actr_review0${String(index + 1)}`,
    operation,
    role: "evidence_reviewer",
    siteId: templates.siteId,
    body: {
      evidenceId: templates.evidenceId,
      expectedVersion: templates.submittedEvidenceVersion,
      reasonCode: "not-ready",
      idempotencyKey: `idem_m0103e${operation.slice(0, 1)}${String(round)}${String(index)}`,
    },
  }));
  return [
    ...reviewers,
    {
      actorId: "actr_operator01",
      operation,
      role: "study_operator",
      siteId: null,
      body: {
        evidenceId: templates.evidenceId,
        expectedVersion: templates.submittedEvidenceVersion,
        reasonCode: "not-ready",
        idempotencyKey: `idem_m0103e${operation.slice(0, 1)}${String(round)}x`,
      },
    },
  ];
}

async function repeat(name: string, run: (round: number) => Promise<void>): Promise<void> {
  const durations: number[] = [];
  for (let round = 0; round < rounds; round += 1) {
    const started = Date.now();
    await run(round);
    durations.push(Date.now() - started);
  }
  console.log(`m0103-bench ${name} ${JSON.stringify({ rounds: durations.length, durations })}`);
  assert.equal(durations.length, rounds);
}

async function runReadersAndWriters(options: {
  readonly template?: string;
  readonly file?: string;
  readonly directory?: string;
  readonly readers: number;
  readonly writers: WriterSpec[];
  readonly expectWriters: (reports: CommandReport[]) => void;
  readonly expectFresh: (before: Counts, fresh: Counts) => void;
  readonly after?: (file: string) => void;
}): Promise<void> {
  const located =
    options.file !== undefined && options.directory !== undefined
      ? { dir: options.directory, file: options.file }
      : materialize(options.template ?? "");
  const before = readCounts(located.file);
  const tracked: Tracked[] = [];
  try {
    const readers = Array.from({ length: options.readers }, (_, index) =>
      start(located.dir, located.file, {
        mode: "snapshot",
        readyFile: path.join(located.dir, `reader-${String(index)}.ready`),
        resultFile: path.join(located.dir, `reader-${String(index)}.json`),
      }),
    );
    tracked.push(...readers);
    await Promise.all(readers.map((item) => waitForFile(item.ready, 30_000)));
    const writers = options.writers.map((spec, index) =>
      start(located.dir, located.file, {
        mode: "command",
        readyFile: path.join(located.dir, `writer-${String(index)}.ready`),
        resultFile: path.join(located.dir, `writer-${String(index)}.json`),
        command: {
          operation: spec.operation,
          actorId: spec.actorId,
          tenantId: spec.tenant ?? tenantId,
          siteId: spec.siteId,
          permissions: perms(spec.role),
          body: spec.body,
        },
      }),
    );
    tracked.push(...writers);
    await Promise.all(writers.map((item) => waitForFile(item.ready, 30_000)));
    for (const writer of writers) {
      release(writer.child);
    }
    const writerExits = await Promise.all(writers.map((item) => item.done));
    assertClean(writerExits, "writer");
    options.expectWriters(writerExits.map(parseCommand));
    for (const reader of readers) {
      release(reader.child);
    }
    const readerExits = await Promise.all(readers.map((item) => item.done));
    assertClean(readerExits, "reader");
    for (const reader of readers) {
      const view = JSON.parse(readFileSync(reader.result, "utf8")) as SnapshotBody;
      assert.deepEqual(view.first, before);
      assert.deepEqual(view.second, before);
      assert.equal(typeof view.pid, "number");
    }
    const fresh = start(located.dir, located.file, {
      mode: "fresh",
      readyFile: path.join(located.dir, "fresh.ready"),
      resultFile: path.join(located.dir, "fresh.json"),
    });
    tracked.push(fresh);
    assertClean([await fresh.done], "fresh");
    const freshView = JSON.parse(readFileSync(fresh.result, "utf8")) as SnapshotBody;
    options.expectFresh(before, freshView.first);
    const inspected = inspect(located.file);
    assert.deepEqual(inspected, freshView.first);
    options.after?.(located.file);
  } finally {
    await stop(tracked);
  }
}

function assertEvidence(file: string, state: string, version: number): void {
  const db = new DatabaseSync(file);
  const row = db.prepare("SELECT state, version FROM evidence").get() as {
    state: string;
    version: number;
  };
  const rows = db.prepare("SELECT COUNT(*) AS n FROM evidence").get() as { n: number };
  db.close();
  assert.equal(row.state, state);
  assert.equal(row.version, version);
  assert.equal(numberOf(rows.n), 1);
}

function countWhere(file: string, table: string, where: string): number {
  const db = new DatabaseSync(file);
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as {
    n: number;
  };
  db.close();
  return numberOf(row.n);
}

function materialize(template: string): { dir: string; file: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "trialrelay-m0103-proc-"));
  const file = path.join(dir, "operational.sqlite");
  copyFileSync(template, file);
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  return { dir, file };
}

function emptyFile(): { dir: string; file: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "trialrelay-m0103-empty-"));
  const file = path.join(dir, "operational.sqlite");
  const db = openSqliteDatabase(file);
  db.close();
  return { dir, file };
}

function start(
  dir: string,
  file: string,
  request: {
    readonly mode: "snapshot" | "fresh" | "command" | "hold";
    readonly readyFile: string;
    readonly resultFile: string;
    readonly command?: {
      readonly operation: WriterSpec["operation"];
      readonly actorId: string;
      readonly tenantId: string;
      readonly siteId: string | null;
      readonly permissions: readonly Permission[];
      readonly body: Record<string, unknown>;
    };
    readonly hold?: { readonly id: string; readonly tenantId: string; readonly code: string };
  },
): Tracked {
  const payload = {
    mode: request.mode,
    file,
    readyFile: request.readyFile,
    resultFile: request.resultFile,
    command:
      request.command === undefined
        ? undefined
        : {
            operation: request.command.operation,
            actorId: request.command.actorId,
            tenantId: request.command.tenantId,
            siteId: request.command.siteId,
            permissions: request.command.permissions,
            body: request.command.body,
          },
    hold: request.hold,
  };
  const child = spawn(
    process.execPath,
    ["--experimental-strip-types", worker, JSON.stringify(payload)],
    {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: dir,
    },
  );
  return {
    child,
    ready: request.readyFile,
    result: request.resultFile,
    done: track(child),
  };
}

function track(child: ChildProcess): Promise<ExitInfo> {
  return new Promise((resolve) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout?.on("data", (chunk: Buffer) => {
      out.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      err.push(chunk);
    });
    child.once("exit", (code, signal) => {
      resolve({
        code,
        signal,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
  });
}

function release(child: ChildProcess): void {
  child.stdin?.write("go\n");
  child.stdin?.end();
}

function waitForFile(file: string, timeoutMs: number): Promise<void> {
  if (existsSync(file)) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      watcher.close();
      if (error === undefined) {
        resolve();
      } else {
        reject(error);
      }
    };
    const timer = setTimeout(() => {
      finish(new Error(`barrier timeout ${path.basename(file)}`));
    }, timeoutMs);
    const watcher = watch(path.dirname(file), () => {
      if (existsSync(file)) {
        finish();
      }
    });
    if (existsSync(file)) {
      finish();
    }
  });
}

async function stop(tracked: readonly Tracked[]): Promise<void> {
  for (const item of tracked) {
    if (item.child.exitCode === null && item.child.signalCode === null) {
      item.child.kill();
    }
  }
  await Promise.all(tracked.map((item) => item.done));
}

function assertClean(exits: readonly ExitInfo[], label: string): void {
  for (const exit of exits) {
    assert.equal(exit.code, 0, `${label} exit ${String(exit.code)} ${exit.stderr}`);
    assert.equal(exit.signal, null, label);
  }
}

function parseCommand(exit: ExitInfo): CommandReport {
  const line = exit.stdout.trim().split("\n").at(-1);
  if (line === undefined || line.length === 0) {
    throw new Error(exit.stderr || "worker produced no result");
  }
  return JSON.parse(line) as CommandReport;
}

function tally(reports: readonly { outcome: string }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const report of reports) {
    counts[report.outcome] = (counts[report.outcome] ?? 0) + 1;
  }
  return counts;
}

function readCounts(file: string): Counts {
  const db = new DatabaseSync(file);
  try {
    return countsOf(db);
  } finally {
    db.close();
  }
}

function inspect(file: string): Counts {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const counts = countsOf(db);
  const foreignKeys = db.prepare("PRAGMA foreign_key_check").all().length;
  db.close();
  assert.equal(foreignKeys, 0);
  assert.equal(validateSqliteDatabase(file), null);
  assert.deepEqual(sqliteRecoveryBlockers(file), []);
  return counts;
}

function countsOf(db: DatabaseSync): Counts {
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM studies) AS studies,
         (SELECT COUNT(*) FROM sites) AS sites,
         (SELECT COUNT(*) FROM audits) AS audits,
         (SELECT COUNT(*) FROM idempotency) AS idempotency,
         (SELECT COUNT(*) FROM evidence WHERE state = 'accepted') AS accepted,
         (SELECT COUNT(*) FROM evidence WHERE state = 'rejected') AS rejected,
         (SELECT COUNT(*) FROM activations) AS activations`,
    )
    .get() as Record<string, number | bigint>;
  return {
    studies: numberOf(row["studies"]),
    sites: numberOf(row["sites"]),
    audits: numberOf(row["audits"]),
    idempotency: numberOf(row["idempotency"]),
    accepted: numberOf(row["accepted"]),
    rejected: numberOf(row["rejected"]),
    activations: numberOf(row["activations"]),
  };
}

function numberOf(value: number | bigint | undefined): number {
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "number") {
    return value;
  }
  throw new Error("missing count");
}

function perms(role: string): readonly Permission[] {
  const value = permissionsForRole(role);
  if (value === null) {
    throw new Error(role);
  }
  return value;
}
