import { OperationalService, type TrustedExecutionContext } from "@trialrelay/application";

import { resolveDemoFixture } from "./demo-identity.ts";

export interface DemoSites {
  north: string | null;
  south: string | null;
  studyId: string | null;
  amendmentId: string | null;
}

export async function seedSyntheticDemo(
  service: OperationalService,
  sites: DemoSites,
): Promise<void> {
  const operator = must("operator", sites);
  const existing = await service.listStudies(operator);
  if (existing.outcome === "applied" && existing.value.length > 0) {
    const overview = await service.getStudyOverview(operator, existing.value[0]?.id ?? "");
    if (overview.outcome === "applied") {
      sites.studyId = overview.value.study.id;
      sites.north = overview.value.sites.find((site) => site.code === "site-north")?.id ?? null;
      sites.south = overview.value.sites.find((site) => site.code === "site-south")?.id ?? null;
      const amendments = await service.listAmendments(operator);
      if (amendments.outcome === "applied") {
        sites.amendmentId = amendments.value[0]?.id ?? null;
      }
    }
    return;
  }
  const study = await service.createStudy(operator, {
    code: "aurora-01",
    idempotencyKey: "idem_demo_study01",
  });
  if (study.outcome !== "applied" && study.outcome !== "duplicate") {
    throw new Error("demo_seed_failed");
  }
  sites.studyId = study.value.id;
  const registrar = must("registrar", sites);
  const north = await service.registerSite(registrar, {
    studyId: study.value.id,
    code: "site-north",
    idempotencyKey: "idem_demo_site_n1",
  });
  const south = await service.registerSite(registrar, {
    studyId: study.value.id,
    code: "site-south",
    idempotencyKey: "idem_demo_site_s1",
  });
  if (north.outcome !== "applied" || south.outcome !== "applied") {
    throw new Error("demo_seed_failed");
  }
  sites.north = north.value.id;
  sites.south = south.value.id;
  const protocol = await service.registerProtocol(operator, {
    studyId: study.value.id,
    label: "protocol-v1",
    idempotencyKey: "idem_demo_ptcl_1",
  });
  if (protocol.outcome !== "applied") {
    throw new Error("demo_seed_failed");
  }
  const amendment = await service.registerAmendment(operator, {
    protocolId: protocol.value.id,
    code: "amendment-a",
    idempotencyKey: "idem_demo_amnd_1",
  });
  if (amendment.outcome !== "applied") {
    throw new Error("demo_seed_failed");
  }
  sites.amendmentId = amendment.value.id;
  const plan = await service.createObligationPlan(operator, {
    amendmentId: amendment.value.id,
    obligations: [
      { code: "training", mandatory: true },
      { code: "documents", mandatory: true },
      { code: "pharmacy", mandatory: true },
      { code: "equipment", mandatory: false },
      { code: "newsletter", mandatory: false },
    ],
    idempotencyKey: "idem_demo_plan_01",
  });
  if (plan.outcome !== "applied") {
    throw new Error("demo_seed_failed");
  }
  const approved = await service.approveObligationPlan(operator, {
    amendmentId: amendment.value.id,
    idempotencyKey: "idem_demo_approve1",
  });
  if (approved.outcome !== "applied") {
    throw new Error("demo_seed_failed");
  }
  const tasks = await service.generateSiteTasks(operator, {
    amendmentId: amendment.value.id,
    idempotencyKey: "idem_demo_tasks_1",
  });
  if (tasks.outcome !== "applied") {
    throw new Error("demo_seed_failed");
  }
  const northContributor = must("contributor_north", sites);
  const northReviewer = must("reviewer_north", sites);
  const training = tasks.value.find(
    (task) => task.siteId === north.value.id && task.obligationCode === "training",
  );
  const documents = tasks.value.find(
    (task) => task.siteId === north.value.id && task.obligationCode === "documents",
  );
  const pharmacy = tasks.value.find(
    (task) => task.siteId === north.value.id && task.obligationCode === "pharmacy",
  );
  if (training === undefined || documents === undefined || pharmacy === undefined) {
    throw new Error("demo_seed_failed");
  }
  const submitted = await service.submitEvidence(northContributor, {
    taskId: training.id,
    idempotencyKey: "idem_demo_sub_trn",
  });
  const waiting = await service.submitEvidence(northContributor, {
    taskId: documents.id,
    idempotencyKey: "idem_demo_sub_doc",
  });
  const rejectedSeed = await service.submitEvidence(northContributor, {
    taskId: pharmacy.id,
    idempotencyKey: "idem_demo_sub_pha",
  });
  if (
    submitted.outcome !== "applied" ||
    waiting.outcome !== "applied" ||
    rejectedSeed.outcome !== "applied"
  ) {
    throw new Error("demo_seed_failed");
  }
  const accepted = await service.acceptEvidence(northReviewer, {
    evidenceId: submitted.value.id,
    expectedVersion: submitted.value.version,
    idempotencyKey: "idem_demo_acc_trn",
  });
  const rejected = await service.rejectEvidence(northReviewer, {
    evidenceId: rejectedSeed.value.id,
    expectedVersion: rejectedSeed.value.version,
    reasonCode: "incomplete",
    idempotencyKey: "idem_demo_rej_pha",
  });
  if (accepted.outcome !== "applied" || rejected.outcome !== "applied") {
    throw new Error("demo_seed_failed");
  }
}

function must(name: string, sites: DemoSites): TrustedExecutionContext {
  const ctx = resolveDemoFixture(name, sites);
  if (ctx === null) {
    throw new Error("demo_seed_failed");
  }
  return ctx;
}
