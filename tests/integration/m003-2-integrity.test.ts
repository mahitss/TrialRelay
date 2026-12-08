import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";

import { createAuditEvent, permissionsForRole } from "@trialrelay/domain";
import {
  createLocalTestExecutionContext,
  emptyOperationalState,
  OPERATIONAL_LIMITS,
  OperationalService,
  validateOperationalState,
  type Clock,
  type TrustedExecutionContext,
} from "@trialrelay/application";
import {
  migrateOperationalFile,
  openJsonDatabase,
  openMemoryDatabase,
  readOperationalFile,
  TransactionalDatabase,
} from "@trialrelay/infrastructure";

const tenantA = "tnt_tenantaaaaaa";
const clock: Clock = { now: () => "2026-12-08T15:04:05Z" };

function actor(
  role: Parameters<typeof permissionsForRole>[0],
  options: { siteId?: string | null; actorId?: string; actorType?: "human" | "ai" | "system" } = {},
): TrustedExecutionContext {
  return createLocalTestExecutionContext({
    actorId: options.actorId ?? "actr_human0001",
    actorType: options.actorType ?? "human",
    tenantId: tenantA,
    siteId: options.siteId ?? null,
    permissions: permissionsForRole(role) ?? [],
    correlationId: "cor_integrity1",
  });
}

function app(database = openMemoryDatabase()): OperationalService {
  return new OperationalService(database, clock);
}

async function auditCount(service: OperationalService): Promise<number> {
  const history = await service.getAuditHistory(
    actor("study_operator", { actorId: "actr_operator01" }),
    0,
    100,
  );
  assert.equal(history.outcome, "applied");
  return history.value.length;
}

test("malformed requests are rejected before any stored change", async () => {
  const database = openMemoryDatabase();
  const service = app(database);
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  const created = await service.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_study0001",
  });
  assert.equal(created.outcome, "applied");
  const before = await auditCount(service);
  const hostile = [
    () => service.createStudy(operator, { code: "NO", idempotencyKey: "idem_study0002" }),
    () =>
      service.createStudy(operator, {
        code: "study-beta",
        idempotencyKey: "idem_study0002",
        actorId: "actr_spoof0001",
      } as never),
    () =>
      service.registerSite(actor("site_registrar", { actorId: "actr_registra01" }), {
        studyId: "not-an-id",
        code: "site-one",
        idempotencyKey: "idem_site00009",
      }),
    () =>
      service.createObligationPlan(operator, {
        amendmentId: "amnd_000000000001",
        obligations: [
          { code: "training", mandatory: true },
          { code: "training", mandatory: false },
        ],
        idempotencyKey: "idem_plan00009",
      }),
    () =>
      service.createObligationPlan(operator, {
        amendmentId: "amnd_000000000001",
        obligations: [],
        idempotencyKey: "idem_plan00008",
      }),
    () =>
      service.acceptEvidence(
        actor("evidence_reviewer", { actorId: "actr_reviewer01", siteId: "site_000000000001" }),
        {
          evidenceId: "evdn_000000000001",
          expectedVersion: -1,
          idempotencyKey: "idem_accept009",
        },
      ),
    () =>
      service.rejectEvidence(
        actor("evidence_reviewer", { actorId: "actr_reviewer01", siteId: "site_000000000001" }),
        {
          evidenceId: "evdn_000000000001",
          expectedVersion: 1,
          idempotencyKey: "idem_reject009",
          reasonCode: "BAD",
        },
      ),
    () => service.getAuditHistory(operator, -1, 10),
    () => service.getStudyOverview(operator, "study"),
    () =>
      service.activateSite(
        actor("activation_authority", { actorId: "actr_activator1", siteId: "site_000000000001" }),
        {
          siteId: "site_000000000001",
          amendmentId: "amnd_000000000001",
          expectedSiteVersion: 1.5,
          reasonCode: "site-ready",
          idempotencyKey: "idem_activate9",
        },
      ),
  ];
  for (const call of hostile) {
    const result = await call();
    assert.equal(result.outcome, "denied");
    assert.equal(result.code, "invalid_input");
    assert.equal("value" in result, false);
  }
  assert.equal(await auditCount(service), before);
  const overview = await service.getStudyOverview(operator, created.value.id);
  assert.equal(overview.outcome, "applied");
  assert.equal(overview.value.sites.length, 0);
});

test("every mutating command denies an unauthorized replay without the prior record", async () => {
  const service = app();
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  const reader = actor("study_reader", { actorId: "actr_reader0001" });
  const study = await service.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_study0001",
  });
  assert.equal(study.outcome, "applied");
  const calls = [
    service.createStudy(reader, { code: "study-alpha", idempotencyKey: "idem_study0001" }),
    service.registerProtocol(reader, {
      studyId: study.value.id,
      label: "protocol-v1",
      idempotencyKey: "idem_protocol9",
    }),
    service.registerAmendment(reader, {
      protocolId: "ptcl_000000000001",
      code: "amendment-a",
      idempotencyKey: "idem_amend0009",
    }),
    service.createObligationPlan(reader, {
      amendmentId: "amnd_000000000001",
      obligations: [{ code: "training", mandatory: true }],
      idempotencyKey: "idem_plan00009",
    }),
    service.approveObligationPlan(reader, {
      amendmentId: "amnd_000000000001",
      idempotencyKey: "idem_approve09",
    }),
    service.generateSiteTasks(reader, {
      amendmentId: "amnd_000000000001",
      idempotencyKey: "idem_tasks0009",
    }),
    service.registerSite(reader, {
      studyId: study.value.id,
      code: "site-one",
      idempotencyKey: "idem_site00009",
    }),
    service.submitEvidence(reader, {
      taskId: "task_000000000001",
      idempotencyKey: "idem_submit009",
    }),
    service.acceptEvidence(reader, {
      evidenceId: "evdn_000000000001",
      expectedVersion: 1,
      idempotencyKey: "idem_accept009",
    }),
    service.rejectEvidence(reader, {
      evidenceId: "evdn_000000000001",
      expectedVersion: 1,
      idempotencyKey: "idem_reject009",
      reasonCode: "hold-site",
    }),
    service.activateSite(reader, {
      siteId: "site_000000000001",
      amendmentId: "amnd_000000000001",
      expectedSiteVersion: 1,
      reasonCode: "site-ready",
      idempotencyKey: "idem_activate9",
    }),
    service.declineSiteActivation(reader, {
      siteId: "site_000000000001",
      amendmentId: "amnd_000000000001",
      expectedSiteVersion: 1,
      reasonCode: "hold-site",
      idempotencyKey: "idem_decline09",
    }),
  ];
  for (const pending of calls) {
    const result = await pending;
    assert.equal(result.outcome, "denied");
    assert.equal("value" in result, false);
  }
});

test("audit and idempotency write failures restore the previous state", async () => {
  const auditFaults = { failNextAuditAppend: true };
  const auditDb = new TransactionalDatabase(emptyOperationalState(), undefined, auditFaults);
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  await assert.rejects(
    () =>
      app(auditDb).createStudy(operator, { code: "study-alpha", idempotencyKey: "idem_auditfail" }),
    /audit_append_failed/,
  );
  auditFaults.failNextAuditAppend = false;
  const created = await app(auditDb).createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_auditfail",
  });
  assert.equal(created.outcome, "applied");

  const idempotencyFaults = { failNextIdempotencyWrite: true };
  const idempotencyDb = new TransactionalDatabase(
    emptyOperationalState(),
    undefined,
    idempotencyFaults,
  );
  await assert.rejects(
    () =>
      app(idempotencyDb).createStudy(operator, {
        code: "study-alpha",
        idempotencyKey: "idem_idemfail1",
      }),
    /idempotency_write_failed/,
  );
  idempotencyFaults.failNextIdempotencyWrite = false;
  const retried = await app(idempotencyDb).createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_idemfail1",
  });
  assert.equal(retried.outcome, "applied");

  const duplicateDb = new TransactionalDatabase(emptyOperationalState());
  const event = createAuditEvent({
    eventId: "evt_000000000099",
    tenantId: tenantA,
    siteId: null,
    actorId: "actr_operator01",
    commandId: "cmd_000000000099",
    operation: "study_create",
    targetEntity: "stdy_000000000099",
    previousVersion: null,
    resultingVersion: 1,
    outcome: "applied",
    reasonCode: "outcome_applied",
    timestamp: "2026-12-08T15:04:05Z",
  });
  assert.equal(event.ok, true);
  await assert.rejects(() =>
    duplicateDb.transact((tx) => {
      tx.appendAudit(event.value);
      tx.appendAudit(event.value);
    }),
  );
  const afterDuplicate = await app(duplicateDb).createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_afterdup1",
  });
  assert.equal(afterDuplicate.outcome, "applied");
});

test("deep validation rejects corrupt records and preserves the file", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m0032-"));
  const file = path.join(directory, "state.json");
  const valid = envelope(emptyOperationalState());
  writeFileSync(file, valid);
  assert.equal(readOperationalFile(valid).studies.length, 0);

  const broken = [
    "",
    "{",
    JSON.stringify({ schemaVersion: 1, state: [] }),
    JSON.stringify({ schemaVersion: 99, state: emptyOperationalState() }),
    JSON.stringify({
      schemaVersion: 1,
      state: { ...emptyOperationalState(), studies: [{ id: "nope" }] },
    }),
    JSON.stringify({
      schemaVersion: 1,
      state: {
        ...emptyOperationalState(),
        studies: [
          study("stdy_000000000001", "study-alpha"),
          study("stdy_000000000001", "study-beta"),
        ],
        sequences: { stdy: 1 },
      },
    }),
    JSON.stringify({
      schemaVersion: 1,
      state: {
        ...emptyOperationalState(),
        studies: [
          study("stdy_000000000001", "study-alpha"),
          study("stdy_000000000002", "study-alpha"),
        ],
        sequences: { stdy: 2 },
      },
    }),
    JSON.stringify({
      schemaVersion: 1,
      state: {
        ...emptyOperationalState(),
        studies: [study("stdy_000000000002", "study-alpha")],
        sequences: { stdy: 1 },
      },
    }),
    JSON.stringify({
      schemaVersion: 1,
      state: {
        ...emptyOperationalState(),
        studies: [study("stdy_000000000001", "study-alpha")],
        sites: [
          {
            id: "site_000000000001",
            tenantId: tenantA,
            studyId: "stdy_000000000099",
            code: "site-one",
            status: "registered",
            version: 1,
          },
        ],
        sequences: { stdy: 1, site: 1 },
      },
    }),
  ];
  for (const raw of broken) {
    writeFileSync(file, raw);
    const before = readFileSync(file, "utf8");
    assert.throws(() => readOperationalFile(raw));
    assert.equal(readFileSync(file, "utf8"), before);
  }

  const original = JSON.stringify({ schemaVersion: 0, state: { unexpected: true } });
  writeFileSync(file, original);
  assert.throws(() => {
    migrateOperationalFile(file, [
      {
        fromVersion: 0,
        toVersion: 1,
        apply() {
          throw new Error("migration_boom");
        },
      },
    ]);
  });
  assert.equal(readFileSync(file, "utf8"), original);

  migrateOperationalFile(file, [
    { fromVersion: 0, toVersion: 1, apply: () => emptyOperationalState() },
  ]);
  assert.equal(readOperationalFile(readFileSync(file, "utf8")).studies.length, 0);
  assert.equal(readFileSync(`${file}.bak`, "utf8"), original);

  const reloaded = app(openJsonDatabase(file));
  return reloaded
    .createStudy(actor("study_operator", { actorId: "actr_operator01" }), {
      code: "study-alpha",
      idempotencyKey: "idem_json000002",
    })
    .then((created) => {
      assert.equal(created.outcome, "applied");
      const again = readOperationalFile(readFileSync(file, "utf8"));
      assert.equal(again.studies.length, 1);
      assert.equal(again.audits.length > 0, true);
    });
});

test("validation time stays bounded for the local limits", () => {
  const samples = [
    ["small", 10],
    ["medium", 100],
    ["maximum", OPERATIONAL_LIMITS.studies],
  ] as const;
  const timings: string[] = [];
  for (const [label, count] of samples) {
    const state = syntheticStudies(count);
    const started = performance.now();
    const validated = validateOperationalState(state);
    const elapsed = performance.now() - started;
    assert.equal(validated.ok, true);
    assert.ok(elapsed < 2_000, `${label} validation took ${elapsed.toFixed(1)} ms`);
    timings.push(`${label}=${elapsed.toFixed(1)}`);
  }
  console.log(`validation_ms ${timings.join(" ")}`);
});

function envelope(state: unknown): string {
  return JSON.stringify({ schemaVersion: 1, validatorVersion: 1, state });
}

function study(id: string, code: string) {
  return {
    id,
    tenantId: tenantA,
    code,
    status: "active",
    version: 1,
    createdBy: "actr_operator01",
  };
}

function syntheticStudies(count: number) {
  const studies = [];
  for (let index = 1; index <= count; index += 1) {
    studies.push(
      study(`stdy_${String(index).padStart(12, "0")}`, `study${String(index).padStart(4, "0")}`),
    );
  }
  return {
    ...emptyOperationalState(),
    sequences: { stdy: count },
    studies,
  };
}
