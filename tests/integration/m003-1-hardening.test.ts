import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { permissionsForRole } from "@trialrelay/domain";
import {
  createLocalTestExecutionContext,
  emptyOperationalState,
  fingerprint,
  OperationalService,
  type Clock,
  type TrustedExecutionContext,
} from "@trialrelay/application";
import {
  openJsonDatabase,
  openMemoryDatabase,
  readOperationalFile,
  TransactionalDatabase,
} from "@trialrelay/infrastructure";

const tenantA = "tnt_tenantaaaaaa";
const tenantB = "tnt_tenantbbbbbb";
const clock: Clock = { now: () => "2026-12-08T15:04:05Z" };

function actor(
  role: Parameters<typeof permissionsForRole>[0],
  options: {
    tenantId?: string;
    siteId?: string | null;
    actorType?: "human" | "ai" | "system";
    actorId?: string;
  } = {},
): TrustedExecutionContext {
  return createLocalTestExecutionContext({
    actorId: options.actorId ?? "actr_human0001",
    actorType: options.actorType ?? "human",
    tenantId: options.tenantId ?? tenantA,
    siteId: options.siteId ?? null,
    permissions: permissionsForRole(role) ?? [],
    correlationId: "cor_hardening1",
  });
}

function service(database = openMemoryDatabase(), now: Clock = clock): OperationalService {
  return new OperationalService(database, now);
}

test("fingerprint sorts object keys and ignores insertion order", () => {
  assert.equal(fingerprint({ b: 1, a: { d: 2, c: 3 } }), fingerprint({ a: { c: 3, d: 2 }, b: 1 }));
  assert.notEqual(fingerprint({ code: "alpha" }), fingerprint({ code: "beta" }));
});

test("authorization runs before an idempotency replay can return data", async () => {
  const database = openMemoryDatabase();
  const app = service(database);
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  const created = await app.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_study0001",
  });
  assert.equal(created.outcome, "applied");

  const reader = actor("study_reader", { actorId: "actr_reader0001" });
  const replay = await app.createStudy(reader, {
    code: "study-alpha",
    idempotencyKey: "idem_study0001",
  });
  assert.equal(replay.outcome, "denied");
  assert.equal(replay.code, "insufficient_permission");
  assert.equal("value" in replay, false);

  const missing = await app.createStudy(reader, {
    code: "study-alpha",
    idempotencyKey: "idem_missing001",
  });
  assert.equal(missing.outcome, "denied");
  assert.equal(missing.code, replay.code);

  const again = await app.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_study0001",
  });
  assert.equal(again.outcome, "duplicate");
  assert.equal(again.value.id, created.value.id);

  await assert.rejects(
    () =>
      app.createStudy(actor("study_operator", { actorId: "bad" }), {
        code: "study-alpha",
        idempotencyKey: "idem_study0001",
      }),
    /audit_rejected/,
  );
  const preserved = await app.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_study0001",
  });
  assert.equal(preserved.outcome, "duplicate");
  assert.equal(preserved.value.id, created.value.id);
});

test("idempotency is bound to tenant, actor, command, and request fingerprint", async () => {
  const app = service();
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  const otherOperator = actor("study_operator", {
    actorId: "actr_operator02",
    tenantId: tenantB,
  });
  const first = await app.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_shared0001",
  });
  assert.equal(first.outcome, "applied");

  const otherCommand = await app.registerProtocol(operator, {
    studyId: first.value.id,
    label: "protocol-v1",
    idempotencyKey: "idem_shared0001",
  });
  assert.equal(otherCommand.outcome, "conflict");
  assert.equal(otherCommand.code, "idempotency_key_reused");
  assert.equal("value" in otherCommand, false);

  const otherPayload = await app.createStudy(operator, {
    code: "study-beta",
    idempotencyKey: "idem_shared0001",
  });
  assert.equal(otherPayload.outcome, "conflict");
  assert.equal(otherPayload.code, "idempotency_key_reused");

  const otherActor = await app.createStudy(
    actor("study_operator", { actorId: "actr_operator03" }),
    { code: "study-alpha", idempotencyKey: "idem_shared0001" },
  );
  assert.equal(otherActor.outcome, "conflict");
  assert.equal(otherActor.code, "idempotency_key_reused");

  const otherTenant = await app.createStudy(otherOperator, {
    code: "study-alpha",
    idempotencyKey: "idem_shared0001",
  });
  assert.equal(otherTenant.outcome, "applied");
  assert.notEqual(otherTenant.value.id, first.value.id);
  const hidden = await app.getStudyOverview(otherOperator, first.value.id);
  assert.equal(hidden.outcome, "denied");
  assert.equal(hidden.code, "not_found");
});

test("stale versions conflict and a rolled-back command keeps no idempotency record", async () => {
  const database = openMemoryDatabase();
  const app = service(database);
  const seeded = await seed(app);
  const stale = await app.acceptEvidence(seeded.reviewer, {
    evidenceId: seeded.evidenceId,
    expectedVersion: 0,
    idempotencyKey: "idem_stale00001",
  });
  assert.equal(stale.outcome, "conflict");
  assert.equal(stale.code, "conflict");
  const current = await app.getSiteExecution(seeded.contributor, seeded.siteId, seeded.amendmentId);
  assert.equal(current.outcome, "applied");
  assert.equal(current.value.evidence[0]?.version, 1);

  let fail = true;
  const durable = new TransactionalDatabase(emptyOperationalState(), () => {
    if (fail) {
      throw new Error("disk");
    }
  });
  const failing = service(durable);
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  await assert.rejects(() =>
    failing.createStudy(operator, { code: "study-alpha", idempotencyKey: "idem_rollback1" }),
  );
  fail = false;
  const retried = await failing.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_rollback1",
  });
  assert.equal(retried.outcome, "applied");
});

test("a required audit failure aborts the business write and the idempotency record", async () => {
  const database = openMemoryDatabase();
  const broken = service(database, { now: () => "not-a-timestamp" });
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  await assert.rejects(
    () => broken.createStudy(operator, { code: "study-alpha", idempotencyKey: "idem_auditfail" }),
    /audit_rejected/,
  );
  const recovered = service(database);
  const created = await recovered.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_auditfail",
  });
  assert.equal(created.outcome, "applied");
  const history = await recovered.getAuditHistory(operator, 0, 20);
  assert.equal(history.outcome, "applied");
  const first = history.value[0];
  assert.ok(first);
  assert.equal(first.timestamp, "2026-12-08T15:04:05Z");
  const page = await recovered.getAuditHistory(operator, 0, 1);
  assert.equal(page.outcome, "applied");
  assert.equal(page.value.length, 1);
  const paged = page.value[0];
  assert.ok(paged);
  assert.equal(paged.eventId, first.eventId);
});

test("site-scoped replay cannot cross sites, actors, or commands", async () => {
  const app = service();
  const seeded = await seed(app);
  const otherContributor = actor("site_contributor", {
    actorId: "actr_contrib002",
    siteId: seeded.siteId,
  });
  const stolen = await app.submitEvidence(otherContributor, {
    taskId: seeded.taskId,
    idempotencyKey: "idem_submit001",
  });
  assert.equal(stolen.outcome, "conflict");
  assert.equal(stolen.code, "idempotency_key_reused");
  assert.equal("value" in stolen, false);

  const reviewerAttempt = await app.acceptEvidence(seeded.contributor, {
    evidenceId: seeded.evidenceId,
    expectedVersion: 1,
    idempotencyKey: "idem_accept001",
  });
  assert.equal(reviewerAttempt.outcome, "denied");
  assert.equal(reviewerAttempt.code, "insufficient_permission");
  assert.equal("value" in reviewerAttempt, false);

  const accepted = await app.acceptEvidence(seeded.reviewer, {
    evidenceId: seeded.evidenceId,
    expectedVersion: 1,
    idempotencyKey: "idem_accept001",
  });
  assert.equal(accepted.outcome, "applied");
  const reader = actor("study_reader", { actorId: "actr_reader0001" });
  const privileged = await app.acceptEvidence(reader, {
    evidenceId: seeded.evidenceId,
    expectedVersion: 1,
    idempotencyKey: "idem_accept001",
  });
  assert.equal(privileged.outcome, "denied");
  assert.equal("value" in privileged, false);

  const otherSite = await app.submitEvidence(
    actor("site_contributor", { actorId: "actr_contrib003", siteId: seeded.otherSiteId }),
    { taskId: seeded.taskId, idempotencyKey: "idem_submit001" },
  );
  assert.equal(otherSite.outcome, "denied");
  assert.equal(otherSite.code, "not_found");
  assert.equal("value" in otherSite, false);

  const ai = actor("activation_authority", {
    actorId: "actr_ai00000001",
    actorType: "ai",
    siteId: seeded.siteId,
  });
  const automated = await app.activateSite(ai, {
    siteId: seeded.siteId,
    amendmentId: seeded.amendmentId,
    expectedSiteVersion: 1,
    reasonCode: "auto-open",
    idempotencyKey: "idem_activate01",
  });
  assert.equal(automated.outcome, "denied");
  assert.equal(automated.code, "non_human_actor");
});

test("relationships, readiness, and activation stay amendment-specific", async () => {
  const app = service();
  const seeded = await seed(app);
  const crossStudy = await app.evaluateSiteReadiness(
    seeded.contributor,
    seeded.siteId,
    seeded.otherAmendmentId,
  );
  assert.equal(crossStudy.outcome, "denied");
  assert.equal(crossStudy.code, "not_found");

  const duplicatePlan = await app.createObligationPlan(
    actor("study_operator", { actorId: "actr_operator01" }),
    {
      amendmentId: seeded.otherAmendmentId,
      obligations: [
        { code: "training", mandatory: true },
        { code: "training", mandatory: false },
      ],
      idempotencyKey: "idem_dupplan001",
    },
  );
  assert.equal(duplicatePlan.outcome, "denied");
  assert.equal(duplicatePlan.code, "invalid_input");

  const readiness = await app.evaluateSiteReadiness(
    seeded.contributor,
    seeded.siteId,
    seeded.amendmentId,
  );
  assert.equal(readiness.outcome, "applied");
  assert.equal(readiness.value.outcome, "not_ready");
  await app.acceptEvidence(seeded.reviewer, {
    evidenceId: seeded.evidenceId,
    expectedVersion: 1,
    idempotencyKey: "idem_accept002",
  });
  const activator = actor("activation_authority", {
    actorId: "actr_activator1",
    siteId: seeded.siteId,
  });
  const activated = await app.activateSite(activator, {
    siteId: seeded.siteId,
    amendmentId: seeded.amendmentId,
    expectedSiteVersion: 1,
    reasonCode: "site-ready",
    idempotencyKey: "idem_activate02",
  });
  assert.equal(activated.outcome, "applied");
  assert.equal(activated.value.decision, "activate");

  const otherActivator = actor("activation_authority", {
    actorId: "actr_activator1",
    siteId: seeded.otherSiteId,
  });
  const declined = await app.declineSiteActivation(otherActivator, {
    siteId: seeded.otherSiteId,
    amendmentId: seeded.amendmentId,
    expectedSiteVersion: 1,
    reasonCode: "hold-site",
    idempotencyKey: "idem_decline002",
  });
  assert.equal(declined.outcome, "applied");
  assert.equal(declined.value.decision, "decline");
  const overview = await app.getStudyOverview(
    actor("study_operator", { actorId: "actr_operator01" }),
    seeded.studyId,
  );
  assert.equal(overview.outcome, "applied");
  const first = overview.value.sites.find((site) => site.id === seeded.siteId);
  const second = overview.value.sites.find((site) => site.id === seeded.otherSiteId);
  assert.equal(first?.status, "activated");
  assert.equal(second?.status, "registered");

  const regenerated = await app.generateSiteTasks(
    actor("study_operator", { actorId: "actr_operator01" }),
    { amendmentId: seeded.amendmentId, idempotencyKey: "idem_tasks0009" },
  );
  assert.equal(regenerated.outcome, "applied");
  assert.ok(regenerated.value.some((task) => task.id === seeded.taskId));
});

test("json files are validated and a failed write restores memory", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-m0031-"));
  const file = path.join(directory, "state.json");
  writeFileSync(file, "");
  assert.throws(() => openJsonDatabase(file), /invalid_operational_file:empty/);
  writeFileSync(file, "{");
  assert.throws(() => openJsonDatabase(file), /invalid_operational_file:malformed/);
  writeFileSync(file, JSON.stringify({ schemaVersion: 1, state: {} }));
  assert.throws(() => openJsonDatabase(file), /invalid_operational_file:state/);
  writeFileSync(file, JSON.stringify({ schemaVersion: 99, state: emptyOperationalState() }));
  assert.throws(() => openJsonDatabase(file), /migration_plan:migration_gap/);
  assert.equal(readFileSync(file, "utf8").includes("99"), true);

  const fresh = path.join(directory, "missing.json");
  const created = service(openJsonDatabase(fresh));
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  const study = await created.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_json000001",
  });
  assert.equal(study.outcome, "applied");
  const leftover = path.join(directory, "missing.json.999.tmp");
  const saved = readFileSync(fresh, "utf8");
  writeFileSync(leftover, "{not-json");
  assert.throws(() => openJsonDatabase(fresh), /recovery_candidate_conflict/);
  assert.equal(readFileSync(leftover, "utf8"), "{not-json");
  assert.equal(readFileSync(fresh, "utf8"), saved);
  unlinkSync(leftover);
  const reloaded = service(openJsonDatabase(fresh));
  const overview = await reloaded.getStudyOverview(operator, study.value.id);
  assert.equal(overview.outcome, "applied");
  assert.equal(overview.value.study.code, "study-alpha");
  const parsed = readOperationalFile(readFileSync(fresh, "utf8"));
  assert.equal(parsed.studies.length, 1);
});

async function seed(app: OperationalService) {
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  const study = await app.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_study0001",
  });
  assert.equal(study.outcome, "applied");
  const other = await app.createStudy(operator, {
    code: "study-beta",
    idempotencyKey: "idem_study0002",
  });
  assert.equal(other.outcome, "applied");
  const site = await app.registerSite(actor("site_registrar", { actorId: "actr_registra01" }), {
    studyId: study.value.id,
    code: "site-one",
    idempotencyKey: "idem_site00001",
  });
  assert.equal(site.outcome, "applied");
  const otherSite = await app.registerSite(
    actor("site_registrar", { actorId: "actr_registra01" }),
    {
      studyId: study.value.id,
      code: "site-two",
      idempotencyKey: "idem_site00002",
    },
  );
  assert.equal(otherSite.outcome, "applied");
  const protocol = await app.registerProtocol(operator, {
    studyId: study.value.id,
    label: "protocol-v1",
    idempotencyKey: "idem_protocol1",
  });
  assert.equal(protocol.outcome, "applied");
  const amendment = await app.registerAmendment(operator, {
    protocolId: protocol.value.id,
    code: "amendment-a",
    idempotencyKey: "idem_amend0001",
  });
  assert.equal(amendment.outcome, "applied");
  const otherProtocol = await app.registerProtocol(operator, {
    studyId: other.value.id,
    label: "protocol-v2",
    idempotencyKey: "idem_protocol2",
  });
  assert.equal(otherProtocol.outcome, "applied");
  const otherAmendment = await app.registerAmendment(operator, {
    protocolId: otherProtocol.value.id,
    code: "amendment-b",
    idempotencyKey: "idem_amend0002",
  });
  assert.equal(otherAmendment.outcome, "applied");
  const plan = await app.createObligationPlan(operator, {
    amendmentId: amendment.value.id,
    obligations: [{ code: "training", mandatory: true }],
    idempotencyKey: "idem_plan00001",
  });
  assert.equal(plan.outcome, "applied");
  const approved = await app.approveObligationPlan(operator, {
    amendmentId: amendment.value.id,
    idempotencyKey: "idem_approve01",
  });
  assert.equal(approved.outcome, "applied");
  const tasks = await app.generateSiteTasks(operator, {
    amendmentId: amendment.value.id,
    idempotencyKey: "idem_tasks0001",
  });
  assert.equal(tasks.outcome, "applied");
  const task = tasks.value.find((item) => item.siteId === site.value.id);
  assert.ok(task);
  const contributor = actor("site_contributor", {
    actorId: "actr_contrib001",
    siteId: site.value.id,
  });
  const submitted = await app.submitEvidence(contributor, {
    taskId: task.id,
    idempotencyKey: "idem_submit001",
  });
  assert.equal(submitted.outcome, "applied");
  return {
    studyId: study.value.id,
    siteId: site.value.id,
    otherSiteId: otherSite.value.id,
    amendmentId: amendment.value.id,
    otherAmendmentId: otherAmendment.value.id,
    taskId: task.id,
    evidenceId: submitted.value.id,
    contributor,
    reviewer: actor("evidence_reviewer", {
      actorId: "actr_reviewer01",
      siteId: site.value.id,
    }),
  };
}
