import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { permissionsForRole } from "@trialrelay/domain";
import {
  createLocalTestExecutionContext,
  OperationalService,
  type TrustedExecutionContext,
} from "@trialrelay/application";
import { openJsonDatabase, openMemoryDatabase } from "@trialrelay/infrastructure";

const tenantA = "tnt_tenantaaaaaa";
const tenantB = "tnt_tenantbbbbbb";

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
    correlationId: "cor_operational",
  });
}

test("synthetic study workflow reaches activation and decline", async () => {
  const service = new OperationalService(openMemoryDatabase());
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  const study = await service.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_study0001",
  });
  assert.equal(study.outcome, "applied");
  const registrarA = actor("site_registrar", { actorId: "actr_registra01" });
  const siteOne = await service.registerSite(registrarA, {
    studyId: study.value.id,
    code: "site-one",
    idempotencyKey: "idem_site00001",
  });
  const siteTwo = await service.registerSite(registrarA, {
    studyId: study.value.id,
    code: "site-two",
    idempotencyKey: "idem_site00002",
  });
  assert.equal(siteOne.outcome, "applied");
  assert.equal(siteTwo.outcome, "applied");
  const protocol = await service.registerProtocol(operator, {
    studyId: study.value.id,
    label: "protocol-v1",
    idempotencyKey: "idem_protocol1",
  });
  assert.equal(protocol.outcome, "applied");
  const amendment = await service.registerAmendment(operator, {
    protocolId: protocol.value.id,
    code: "amendment-a",
    idempotencyKey: "idem_amend0001",
  });
  assert.equal(amendment.outcome, "applied");
  const plan = await service.createObligationPlan(operator, {
    amendmentId: amendment.value.id,
    obligations: [
      { code: "training", mandatory: true },
      { code: "pharmacy", mandatory: true },
      { code: "brochure", mandatory: false },
      { code: "poster", mandatory: false },
    ],
    idempotencyKey: "idem_plan00001",
  });
  assert.equal(plan.outcome, "applied");
  const approved = await service.approveObligationPlan(operator, {
    amendmentId: amendment.value.id,
    idempotencyKey: "idem_approve01",
  });
  assert.equal(approved.outcome, "applied");
  const tasks = await service.generateSiteTasks(operator, {
    amendmentId: amendment.value.id,
    idempotencyKey: "idem_tasks0001",
  });
  assert.equal(tasks.outcome, "applied");
  assert.equal(tasks.value.length, 8);
  const again = await service.generateSiteTasks(operator, {
    amendmentId: amendment.value.id,
    idempotencyKey: "idem_tasks0002",
  });
  assert.equal(again.outcome, "applied");
  assert.equal(again.value.length, 8);

  const contributorOne = actor("site_contributor", {
    actorId: "actr_contrib001",
    siteId: siteOne.value.id,
  });
  const contributorTwo = actor("site_contributor", {
    actorId: "actr_contrib002",
    siteId: siteTwo.value.id,
  });
  const submitted = [];
  for (const task of tasks.value.filter((task) => task.siteId === siteOne.value.id)) {
    const result = await service.submitEvidence(contributorOne, {
      taskId: task.id,
      idempotencyKey: `idem_sub_${task.obligationCode}_1`,
    });
    assert.equal(result.outcome, "applied");
    submitted.push(result.value);
  }
  const rejected = submitted[0];
  assert.ok(rejected);
  const reviewerOne = actor("evidence_reviewer", {
    actorId: "actr_review0001",
    siteId: siteOne.value.id,
  });
  const rejection = await service.rejectEvidence(reviewerOne, {
    evidenceId: rejected.id,
    expectedVersion: rejected.version,
    reasonCode: "incomplete",
    idempotencyKey: "idem_reject001",
  });
  assert.equal(rejection.outcome, "applied");
  const resubmitted = await service.submitEvidence(contributorOne, {
    taskId: rejected.taskId,
    idempotencyKey: "idem_resubmit1",
  });
  assert.equal(resubmitted.outcome, "applied");
  for (const item of [resubmitted.value, ...submitted.slice(1)]) {
    const accepted = await service.acceptEvidence(reviewerOne, {
      evidenceId: item.id,
      expectedVersion: item.version,
      idempotencyKey: `idem_acc_${item.id.slice(-4)}`,
    });
    assert.equal(accepted.outcome, "applied");
  }
  const reviewerTwoEarly = actor("evidence_reviewer", {
    actorId: "actr_review0002",
    siteId: siteTwo.value.id,
  });
  const notReady = await service.evaluateSiteReadiness(
    reviewerTwoEarly,
    siteTwo.value.id,
    amendment.value.id,
  );
  assert.equal(notReady.outcome, "applied");
  assert.equal(notReady.value.outcome, "not_ready");
  const siteTwoTasks = tasks.value.filter((task) => task.siteId === siteTwo.value.id);
  const reviewerTwo = reviewerTwoEarly;
  for (const task of siteTwoTasks) {
    const sent = await service.submitEvidence(contributorTwo, {
      taskId: task.id,
      idempotencyKey: `idem_s2_${task.obligationCode}`,
    });
    assert.equal(sent.outcome, "applied");
    const accepted = await service.acceptEvidence(reviewerTwo, {
      evidenceId: sent.value.id,
      expectedVersion: sent.value.version,
      idempotencyKey: `idem_a2_${task.obligationCode}`,
    });
    assert.equal(accepted.outcome, "applied");
  }
  const ready = await service.evaluateSiteReadiness(
    reviewerTwo,
    siteTwo.value.id,
    amendment.value.id,
  );
  assert.equal(ready.outcome, "applied");
  assert.equal(ready.value.outcome, "ready");
  const activatorTwo = actor("activation_authority", {
    actorId: "actr_activat002",
    siteId: siteTwo.value.id,
  });
  const activated = await service.activateSite(activatorTwo, {
    siteId: siteTwo.value.id,
    amendmentId: amendment.value.id,
    expectedSiteVersion: 1,
    reasonCode: "obligations-met",
    idempotencyKey: "idem_activate2",
  });
  assert.equal(activated.outcome, "applied");
  assert.equal(activated.value.decision, "activate");
  const activatorOne = actor("activation_authority", {
    actorId: "actr_activat001",
    siteId: siteOne.value.id,
  });
  const declined = await service.declineSiteActivation(activatorOne, {
    siteId: siteOne.value.id,
    amendmentId: amendment.value.id,
    expectedSiteVersion: 1,
    reasonCode: "hold-site",
    idempotencyKey: "idem_decline01",
  });
  assert.equal(declined.outcome, "applied");
  assert.equal(declined.value.decision, "decline");
  assert.equal(declined.value.readiness, "ready");
  const history = await service.getAuditHistory(operator, 0, 100);
  assert.equal(history.outcome, "applied");
  assert.ok(history.value.length > 8);
});

test("cross-tenant reads and client actor fields do not grant access", async () => {
  const service = new OperationalService(openMemoryDatabase());
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  const created = await service.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_study0001",
  });
  assert.equal(created.outcome, "applied");
  const other = actor("study_operator", { tenantId: tenantB, actorId: "actr_operator02" });
  const hidden = await service.getStudyOverview(other, created.value.id);
  assert.equal(hidden.outcome, "denied");
  assert.equal(hidden.code, "not_found");
  const spoofed = await service.activateSite(
    actor("site_contributor", {
      actorId: "actr_contrib001",
      siteId: "site_000000000001",
      actorType: "ai",
    }),
    {
      siteId: "site_000000000001",
      amendmentId: "amnd_000000000001",
      expectedSiteVersion: 1,
      reasonCode: "spoofed",
      idempotencyKey: "idem_spoof0001",
    },
  );
  assert.equal(spoofed.outcome, "denied");
});

test("stale evidence versions conflict and duplicate keys do not review twice", async () => {
  const database = openMemoryDatabase();
  const service = new OperationalService(database);
  const operator = actor("study_operator", { actorId: "actr_operator01" });
  const study = await service.createStudy(operator, {
    code: "study-alpha",
    idempotencyKey: "idem_study0001",
  });
  assert.equal(study.outcome, "applied");
  const site = await service.registerSite(actor("site_registrar", { actorId: "actr_registra01" }), {
    studyId: study.value.id,
    code: "site-one",
    idempotencyKey: "idem_site00001",
  });
  assert.equal(site.outcome, "applied");
  const protocol = await service.registerProtocol(operator, {
    studyId: study.value.id,
    label: "protocol-v1",
    idempotencyKey: "idem_protocol1",
  });
  assert.equal(protocol.outcome, "applied");
  const amendment = await service.registerAmendment(operator, {
    protocolId: protocol.value.id,
    code: "amendment-a",
    idempotencyKey: "idem_amend0001",
  });
  assert.equal(amendment.outcome, "applied");
  await service.createObligationPlan(operator, {
    amendmentId: amendment.value.id,
    obligations: [{ code: "training", mandatory: true }],
    idempotencyKey: "idem_plan00001",
  });
  await service.approveObligationPlan(operator, {
    amendmentId: amendment.value.id,
    idempotencyKey: "idem_approve01",
  });
  const tasks = await service.generateSiteTasks(operator, {
    amendmentId: amendment.value.id,
    idempotencyKey: "idem_tasks0001",
  });
  assert.equal(tasks.outcome, "applied");
  const task = tasks.value[0];
  assert.ok(task);
  const contributor = actor("site_contributor", {
    actorId: "actr_contrib001",
    siteId: site.value.id,
  });
  const submitted = await service.submitEvidence(contributor, {
    taskId: task.id,
    idempotencyKey: "idem_submit001",
  });
  assert.equal(submitted.outcome, "applied");
  const reviewerA = actor("evidence_reviewer", {
    actorId: "actr_review0001",
    siteId: site.value.id,
  });
  const reviewerB = actor("evidence_reviewer", {
    actorId: "actr_review0002",
    siteId: site.value.id,
  });
  const [first, second] = await Promise.all([
    service.acceptEvidence(reviewerA, {
      evidenceId: submitted.value.id,
      expectedVersion: submitted.value.version,
      idempotencyKey: "idem_race_0001",
    }),
    service.acceptEvidence(reviewerB, {
      evidenceId: submitted.value.id,
      expectedVersion: submitted.value.version,
      idempotencyKey: "idem_race_0002",
    }),
  ]);
  const outcomes = [first.outcome, second.outcome].sort();
  assert.deepEqual(outcomes, ["applied", "conflict"]);
  const duplicate = await service.acceptEvidence(reviewerA, {
    evidenceId: submitted.value.id,
    expectedVersion: submitted.value.version,
    idempotencyKey: "idem_race_0001",
  });
  assert.equal(duplicate.outcome, "duplicate");
  const self = await service.acceptEvidence(
    actor("evidence_reviewer", { actorId: "actr_contrib001", siteId: site.value.id }),
    {
      evidenceId: submitted.value.id,
      expectedVersion: submitted.value.version + 1,
      idempotencyKey: "idem_self_0001",
    },
  );
  assert.equal(self.outcome, "denied");
  assert.equal(self.code, "self_review");
});

test("a failed transaction does not persist and a json file reloads", async () => {
  const database = openMemoryDatabase();
  await assert.rejects(
    database.transact((tx) => {
      tx.insertStudy({
        id: "stdy_000000000099",
        tenantId: tenantA,
        code: "study-alpha",
        status: "active",
        version: 1,
        createdBy: "actr_operator01",
      });
      throw new Error("rollback");
    }),
  );
  const service = new OperationalService(database);
  const missing = await service.getStudyOverview(actor("study_operator"), "stdy_000000000099");
  assert.equal(missing.outcome, "denied");

  const directory = mkdtempSync(path.join(tmpdir(), "trialrelay-"));
  const file = path.join(directory, "state.json");
  const durable = new OperationalService(openJsonDatabase(file));
  const created = await durable.createStudy(
    actor("study_operator", { actorId: "actr_operator01" }),
    {
      code: "study-alpha",
      idempotencyKey: "idem_study0001",
    },
  );
  assert.equal(created.outcome, "applied");
  const reloaded = new OperationalService(openJsonDatabase(file));
  const overview = await reloaded.getStudyOverview(actor("study_operator"), created.value.id);
  assert.equal(overview.outcome, "applied");
});
