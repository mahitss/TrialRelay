import {
  authorizeTrustedCommand,
  createAuditEvent,
  decideActivation,
  decideVersionedEvidenceCommand,
  evaluateReadiness,
  isIdempotencyKey,
  isOperationalCode,
  parseAmendmentId,
  type AuditOutcome,
  type Permission,
  type ReadinessBlocker,
} from "@trialrelay/domain";

import type { TrustedExecutionContext } from "./context.ts";
import { fingerprint } from "./fingerprint.ts";
import {
  carriesClientIdentity,
  parseActivationRequest,
  parseAmendmentRequest,
  parseCreateStudyRequest,
  parsePage,
  parsePlanRequest,
  parseRegisterAmendmentRequest,
  parseRegisterProtocolRequest,
  parseRegisterSiteRequest,
  parseReviewEvidenceRequest,
  parseSiteAndAmendment,
  parseStudyIdArgument,
  parseSubmitEvidenceRequest,
} from "./request-validation.ts";
import type {
  ActivationRecord,
  AmendmentRecord,
  EvidenceRecord,
  ObligationInput,
  PlanRecord,
  ProtocolRecord,
  SiteRecord,
  StudyRecord,
  TaskRecord,
} from "./records.ts";
import type { OperationalDatabase, UnitOfWork } from "./unit-of-work.ts";

const CODE = { test: (value: string): boolean => isOperationalCode(value) };
const IDEMPOTENCY = { test: (value: string): boolean => isIdempotencyKey(value) };

export interface ReadinessView {
  readonly outcome: "ready" | "not_ready";
  readonly blockers: readonly ReadinessBlocker[];
  readonly optionalOutstanding: readonly { readonly key: string; readonly state: "unsatisfied" }[];
  readonly awaitingReview: number;
  readonly evaluatedAt: string;
}

export interface SiteExecutionView {
  readonly site: SiteRecord;
  readonly tasks: readonly TaskRecord[];
  readonly evidence: readonly EvidenceRecord[];
  readonly obligations: readonly ObligationInput[];
  readonly activation: ActivationRecord | null;
}

export interface PortfolioSnapshot {
  readonly studies: readonly {
    readonly study: StudyRecord;
    readonly siteCount: number;
    readonly amendmentCount: number;
    readonly outstandingTasks: number;
    readonly awaitingReview: number;
    readonly readySites: number;
    readonly blockedSites: number;
    readonly latestActivity: AuditEventView | null;
    readonly sites: readonly {
      readonly site: SiteRecord;
      readonly readiness: "ready" | "not_ready";
    }[];
  }[];
}

export interface StudyWorkspace {
  readonly study: StudyRecord;
  readonly sites: readonly SiteRecord[];
  readonly protocols: readonly ProtocolRecord[];
  readonly amendments: readonly {
    readonly amendment: AmendmentRecord;
    readonly plan: PlanRecord | null;
  }[];
  readonly recentActivity: readonly AuditEventView[];
}

export type CommandOutcome<T> =
  | { readonly outcome: "applied"; readonly value: T }
  | { readonly outcome: "duplicate"; readonly value: T }
  | { readonly outcome: "denied"; readonly code: string }
  | { readonly outcome: "conflict"; readonly code: "conflict" | "idempotency_key_reused" }
  | { readonly outcome: "invalid_transition" };

export interface CreateStudyRequest {
  readonly code: string;
  readonly idempotencyKey: string;
}

export interface RegisterSiteRequest {
  readonly studyId: string;
  readonly code: string;
  readonly idempotencyKey: string;
}

export interface RegisterProtocolRequest {
  readonly studyId: string;
  readonly label: string;
  readonly idempotencyKey: string;
}

export interface RegisterAmendmentRequest {
  readonly protocolId: string;
  readonly code: string;
  readonly idempotencyKey: string;
}

export interface PlanRequest {
  readonly amendmentId: string;
  readonly obligations: readonly ObligationInput[];
  readonly idempotencyKey: string;
}

export interface AmendmentRequest {
  readonly amendmentId: string;
  readonly idempotencyKey: string;
}

export interface SubmitEvidenceRequest {
  readonly taskId: string;
  readonly idempotencyKey: string;
}

export interface ReviewEvidenceRequest {
  readonly evidenceId: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly reasonCode?: string;
}

export interface ActivationRequest {
  readonly siteId: string;
  readonly amendmentId: string;
  readonly expectedSiteVersion: number;
  readonly idempotencyKey: string;
  readonly reasonCode: string;
}

/**
 * Orchestrates domain rules. Authentication is not performed here.
 * `ctx` must come from a trusted adapter. Request objects do not carry actor or tenant identity.
 */
export interface Clock {
  now(): string;
}

export const systemClock: Clock = {
  now() {
    return `${new Date().toISOString().slice(0, 19)}Z`;
  },
};

export class OperationalService {
  private readonly database: OperationalDatabase;
  private readonly clock: Clock;

  constructor(database: OperationalDatabase, clock: Clock = systemClock) {
    this.database = database;
    this.clock = clock;
  }

  createStudy(
    ctx: TrustedExecutionContext,
    input: CreateStudyRequest,
  ): Promise<CommandOutcome<StudyRecord>> {
    const parsed = parseCreateStudyRequest(input);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    const request = parsed.value;
    return this.mutate(
      ctx,
      request.idempotencyKey,
      "study:create",
      fingerprint({ code: request.code }),
      () => ({ tenantId: ctx.tenantId, siteId: null }),
      (study) => study.id,
      (tx, replay) => {
        if (replay !== null) {
          const found = tx.findStudy(ctx.tenantId, replay);
          if (found) {
            return { outcome: "duplicate", value: found };
          }
        }
        if (!CODE.test(request.code)) {
          return this.deny(tx, ctx, "study_create", "invalid_input");
        }
        const allowed = this.allow(tx, ctx, "study:create", {
          tenantId: ctx.tenantId,
          siteId: null,
        });
        if (allowed.outcome !== "allowed") {
          return allowed;
        }
        if (tx.listStudies(ctx.tenantId).some((item) => item.code === request.code)) {
          return this.deny(tx, ctx, "study_create", "invalid_input");
        }
        const study: StudyRecord = {
          id: tx.nextId("stdy"),
          tenantId: ctx.tenantId,
          code: request.code,
          status: "active",
          version: 1,
          createdBy: ctx.actorId,
        };
        tx.insertStudy(study);
        this.audit(tx, ctx, "study_create", study.id, null, "applied", "outcome_applied", null, 1);
        return this.applied(study);
      },
    );
  }

  registerSite(
    ctx: TrustedExecutionContext,
    input: RegisterSiteRequest,
  ): Promise<CommandOutcome<SiteRecord>> {
    const parsed = parseRegisterSiteRequest(input);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    const request = parsed.value;
    return this.mutate(
      ctx,
      request.idempotencyKey,
      "site:register",
      fingerprint({ studyId: request.studyId, code: request.code }),
      (tx) => {
        const study = tx.findStudy(ctx.tenantId, request.studyId);
        return study === null ? null : { tenantId: study.tenantId, siteId: null };
      },
      (site) => site.id,
      (tx, replay) => {
        const existing = replay === null ? null : tx.findSite(ctx.tenantId, replay);
        if (existing) {
          return { outcome: "duplicate", value: existing };
        }
        if (!CODE.test(request.code) || tx.findStudy(ctx.tenantId, request.studyId) === null) {
          return this.deny(tx, ctx, "site_register", "not_found");
        }
        const allowed = this.allow(tx, ctx, "site:register", {
          tenantId: ctx.tenantId,
          siteId: null,
        });
        if (allowed.outcome !== "allowed") {
          return allowed;
        }
        if (
          tx.listSites(ctx.tenantId, request.studyId).some((item) => item.code === request.code)
        ) {
          return this.deny(tx, ctx, "site_register", "invalid_input");
        }
        const site: SiteRecord = {
          id: tx.nextId("site"),
          tenantId: ctx.tenantId,
          studyId: request.studyId,
          code: request.code,
          status: "registered",
          version: 1,
        };
        tx.insertSite(site);
        this.audit(tx, ctx, "site_register", site.id, site.id, "applied", "applied", null, 1);
        return this.applied(site);
      },
    );
  }

  registerProtocol(
    ctx: TrustedExecutionContext,
    input: RegisterProtocolRequest,
  ): Promise<CommandOutcome<ProtocolRecord>> {
    const parsed = parseRegisterProtocolRequest(input);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    const request = parsed.value;
    return this.mutate(
      ctx,
      request.idempotencyKey,
      "protocol:register",
      fingerprint({ studyId: request.studyId, label: request.label }),
      (tx) => {
        const study = tx.findStudy(ctx.tenantId, request.studyId);
        return study === null ? null : { tenantId: study.tenantId, siteId: null };
      },
      (protocol) => protocol.id,
      (tx, replay) => {
        if (replay !== null) {
          const found = tx.findProtocol(ctx.tenantId, replay);
          if (found) {
            return { outcome: "duplicate", value: found };
          }
        }
        if (!CODE.test(request.label) || tx.findStudy(ctx.tenantId, request.studyId) === null) {
          return this.deny(tx, ctx, "protocol_register", "not_found");
        }
        const allowed = this.allow(tx, ctx, "protocol:register", {
          tenantId: ctx.tenantId,
          siteId: null,
        });
        if (allowed.outcome !== "allowed") {
          return allowed;
        }
        const protocol: ProtocolRecord = {
          id: tx.nextId("ptcl"),
          tenantId: ctx.tenantId,
          studyId: request.studyId,
          label: request.label,
          version: 1,
        };
        tx.insertProtocol(protocol);
        this.audit(tx, ctx, "protocol_register", protocol.id, null, "applied", "applied", null, 1);
        return this.applied(protocol);
      },
    );
  }

  registerAmendment(
    ctx: TrustedExecutionContext,
    input: RegisterAmendmentRequest,
  ): Promise<CommandOutcome<AmendmentRecord>> {
    const parsed = parseRegisterAmendmentRequest(input);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    const request = parsed.value;
    return this.mutate(
      ctx,
      request.idempotencyKey,
      "amendment:register",
      fingerprint({ protocolId: request.protocolId, code: request.code }),
      (tx) => {
        const protocol = tx.findProtocol(ctx.tenantId, request.protocolId);
        return protocol === null ? null : { tenantId: protocol.tenantId, siteId: null };
      },
      (amendment) => amendment.id,
      (tx, replay) => {
        if (replay !== null) {
          const found = tx.findAmendment(ctx.tenantId, replay);
          if (found) {
            return { outcome: "duplicate", value: found };
          }
        }
        const protocol = tx.findProtocol(ctx.tenantId, request.protocolId);
        if (!CODE.test(request.code) || protocol === null) {
          return this.deny(tx, ctx, "amendment_register", "not_found");
        }
        const allowed = this.allow(tx, ctx, "amendment:register", {
          tenantId: ctx.tenantId,
          siteId: null,
        });
        if (allowed.outcome !== "allowed") {
          return allowed;
        }
        const amendment: AmendmentRecord = {
          id: tx.nextId("amnd"),
          tenantId: protocol.tenantId,
          studyId: protocol.studyId,
          protocolId: protocol.id,
          code: request.code,
          version: 1,
        };
        tx.insertAmendment(amendment);
        this.audit(
          tx,
          ctx,
          "amendment_register",
          amendment.id,
          null,
          "applied",
          "applied",
          null,
          1,
        );
        return this.applied(amendment);
      },
    );
  }

  createObligationPlan(
    ctx: TrustedExecutionContext,
    input: PlanRequest,
  ): Promise<CommandOutcome<PlanRecord>> {
    const parsed = parsePlanRequest(input);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    const request = parsed.value;
    return this.mutate(
      ctx,
      request.idempotencyKey,
      "plan:write",
      fingerprint({
        amendmentId: request.amendmentId,
        obligations: request.obligations.map((item) => ({
          code: item.code,
          mandatory: item.mandatory,
        })),
      }),
      (tx) => {
        const amendment = tx.findAmendment(ctx.tenantId, request.amendmentId);
        return amendment === null ? null : { tenantId: amendment.tenantId, siteId: null };
      },
      (plan) => plan.id,
      (tx, replay) => {
        if (replay !== null) {
          const found = tx.findPlan(ctx.tenantId, request.amendmentId);
          if (found?.id === replay) {
            return { outcome: "duplicate", value: found };
          }
        }
        const amendment = tx.findAmendment(ctx.tenantId, request.amendmentId);
        if (
          amendment === null ||
          request.obligations.length === 0 ||
          request.obligations.some((item) => !CODE.test(item.code)) ||
          new Set(request.obligations.map((item) => item.code)).size !== request.obligations.length
        ) {
          return this.deny(tx, ctx, "plan_write", "invalid_input");
        }
        const current = tx.findPlan(ctx.tenantId, amendment.id);
        const executionStarted = tx
          .listSites(ctx.tenantId, amendment.studyId)
          .some((site) => tx.listTasks(ctx.tenantId, site.id, amendment.id).length > 0);
        if (current?.status === "approved" || executionStarted) {
          return this.deny(tx, ctx, "plan_write", "plan_locked");
        }
        const allowed = this.allow(tx, ctx, "plan:write", { tenantId: ctx.tenantId, siteId: null });
        if (allowed.outcome !== "allowed") {
          return allowed;
        }
        const plan: PlanRecord = {
          id: current?.id ?? tx.nextId("plan"),
          tenantId: ctx.tenantId,
          amendmentId: amendment.id,
          status: "draft",
          obligations: request.obligations.map((item) => ({
            code: item.code,
            mandatory: item.mandatory,
          })),
          version: (current?.version ?? 0) + 1,
          approvedBy: null,
        };
        if (current === null) {
          tx.insertPlan(plan);
        } else {
          tx.savePlan(plan);
        }
        this.audit(
          tx,
          ctx,
          "plan_write",
          plan.id,
          null,
          "applied",
          "applied",
          current?.version ?? null,
          plan.version,
        );
        return this.applied(plan);
      },
    );
  }

  approveObligationPlan(
    ctx: TrustedExecutionContext,
    input: AmendmentRequest,
  ): Promise<CommandOutcome<PlanRecord>> {
    const parsed = parseAmendmentRequest(input);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    const request = parsed.value;
    return this.mutate(
      ctx,
      request.idempotencyKey,
      "plan:approve",
      fingerprint({ amendmentId: request.amendmentId }),
      (tx) => {
        const amendment = tx.findAmendment(ctx.tenantId, request.amendmentId);
        return amendment === null ? null : { tenantId: amendment.tenantId, siteId: null };
      },
      (plan) => plan.id,
      (tx, replay) => {
        const plan = tx.findPlan(ctx.tenantId, request.amendmentId);
        if (replay !== null && plan?.id === replay) {
          return { outcome: "duplicate", value: plan };
        }
        if (plan === null || plan.obligations.length === 0) {
          return this.deny(tx, ctx, "plan_approve", "invalid_input");
        }
        const allowed = this.allow(tx, ctx, "plan:approve", {
          tenantId: ctx.tenantId,
          siteId: null,
        });
        if (allowed.outcome !== "allowed") {
          return allowed;
        }
        const approved: PlanRecord = {
          ...plan,
          status: "approved",
          approvedBy: ctx.actorId,
          version: plan.version + 1,
        };
        tx.savePlan(approved);
        this.audit(
          tx,
          ctx,
          "plan_approve",
          approved.id,
          null,
          "applied",
          "applied",
          plan.version,
          approved.version,
        );
        return this.applied(approved);
      },
    );
  }

  generateSiteTasks(
    ctx: TrustedExecutionContext,
    input: AmendmentRequest,
  ): Promise<CommandOutcome<readonly TaskRecord[]>> {
    const parsed = parseAmendmentRequest(input);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    const request = parsed.value;
    return this.mutate<readonly TaskRecord[]>(
      ctx,
      request.idempotencyKey,
      "task:generate",
      fingerprint({ amendmentId: request.amendmentId }),
      (tx) => {
        const amendment = tx.findAmendment(ctx.tenantId, request.amendmentId);
        return amendment === null ? null : { tenantId: amendment.tenantId, siteId: null };
      },
      () => request.amendmentId,
      (tx, replay) => {
        const amendment = tx.findAmendment(ctx.tenantId, request.amendmentId);
        if (replay !== null && amendment?.id === replay) {
          const tasks = tx
            .listSites(ctx.tenantId, amendment.studyId)
            .flatMap((site) => tx.listTasks(ctx.tenantId, site.id, amendment.id));
          return { outcome: "duplicate", value: tasks };
        }
        const plan = tx.findPlan(ctx.tenantId, request.amendmentId);
        if (amendment === null || plan === null || plan.status !== "approved") {
          return this.deny(tx, ctx, "task_generate", "invalid_input");
        }
        const allowed = this.allow(tx, ctx, "task:generate", {
          tenantId: ctx.tenantId,
          siteId: null,
        });
        if (allowed.outcome !== "allowed") {
          return allowed;
        }
        const created: TaskRecord[] = [];
        for (const site of tx.listSites(ctx.tenantId, amendment.studyId)) {
          for (const obligation of plan.obligations) {
            const existing = tx.findTaskByKey(ctx.tenantId, site.id, amendment.id, obligation.code);
            if (existing !== null) {
              created.push(existing);
              continue;
            }
            const task: TaskRecord = {
              id: tx.nextId("task"),
              tenantId: ctx.tenantId,
              studyId: amendment.studyId,
              siteId: site.id,
              amendmentId: amendment.id,
              obligationCode: obligation.code,
              version: 1,
            };
            tx.insertTask(task);
            created.push(task);
          }
        }
        this.audit(
          tx,
          ctx,
          "task_generate",
          amendment.id,
          null,
          "applied",
          "outcome_applied",
          null,
          created.length,
        );
        return { outcome: "applied", value: created };
      },
    );
  }

  submitEvidence(
    ctx: TrustedExecutionContext,
    input: unknown,
  ): Promise<CommandOutcome<EvidenceRecord>> {
    const parsed = parseSubmitEvidenceRequest(input);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    const request = parsed.value;
    return this.mutate(
      ctx,
      request.idempotencyKey,
      "evidence:submit",
      fingerprint({ taskId: request.taskId }),
      (tx) => {
        const task = tx.findTask(ctx.tenantId, request.taskId);
        return task === null ? null : { tenantId: task.tenantId, siteId: task.siteId };
      },
      (evidence) => evidence.id,
      (tx, replay) => {
        if (replay !== null) {
          const found = tx.findEvidence(ctx.tenantId, replay);
          if (found) {
            return { outcome: "duplicate", value: found };
          }
        }
        const task = tx.findTask(ctx.tenantId, request.taskId);
        if (task === null) {
          return this.deny(tx, ctx, "evidence_submit", "not_found");
        }
        const allowed = this.allow(tx, ctx, "evidence:submit", {
          tenantId: task.tenantId,
          siteId: task.siteId,
        });
        if (allowed.outcome !== "allowed") {
          return allowed;
        }
        return this.transitionEvidence(tx, ctx, task, "submit", null, request.idempotencyKey);
      },
    );
  }

  acceptEvidence(
    ctx: TrustedExecutionContext,
    input: unknown,
  ): Promise<CommandOutcome<EvidenceRecord>> {
    const parsed = parseReviewEvidenceRequest(input, false);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    return this.review(ctx, parsed.value, "accept", "evidence:accept");
  }

  rejectEvidence(
    ctx: TrustedExecutionContext,
    input: unknown,
  ): Promise<CommandOutcome<EvidenceRecord>> {
    const parsed = parseReviewEvidenceRequest(input, true);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    return this.review(ctx, parsed.value, "reject", "evidence:reject");
  }

  evaluateSiteReadiness(
    ctx: TrustedExecutionContext,
    siteId: string,
    amendmentId: string,
  ): Promise<CommandOutcome<ReadinessView>> {
    const ids = parseSiteAndAmendment(siteId, amendmentId);
    if (ids === null) {
      return this.rejected();
    }
    return this.database.transact((tx) => {
      const allowed = this.allow(tx, ctx, "site:read", {
        tenantId: ctx.tenantId,
        siteId: ctx.siteId,
      });
      if (allowed.outcome !== "allowed") {
        return allowed;
      }
      const site = tx.findSite(ctx.tenantId, siteId);
      const amendment = tx.findAmendment(ctx.tenantId, amendmentId);
      const plan = amendment === null ? null : tx.findPlan(ctx.tenantId, amendment.id);
      if (
        site === null ||
        amendment === null ||
        plan === null ||
        site.id !== ctx.siteId ||
        site.studyId !== amendment.studyId
      ) {
        return this.deny(tx, ctx, "readiness", "not_found");
      }
      const view = this.readinessView(tx, ctx.tenantId, site.id, amendmentId, plan);
      if (view === null) {
        return this.deny(tx, ctx, "readiness", "invalid_requirement");
      }
      return { outcome: "applied", value: view };
    });
  }

  activateSite(
    ctx: TrustedExecutionContext,
    input: unknown,
  ): Promise<CommandOutcome<ActivationRecord>> {
    const parsed = parseActivationRequest(input);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    return this.activation(ctx, parsed.value, "activate");
  }

  declineSiteActivation(
    ctx: TrustedExecutionContext,
    input: ActivationRequest,
  ): Promise<CommandOutcome<ActivationRecord>> {
    const parsed = parseActivationRequest(input);
    if (!parsed.ok || carriesClientIdentity(input)) {
      return this.rejected();
    }
    return this.activation(ctx, parsed.value, "decline");
  }

  listStudies(ctx: TrustedExecutionContext): Promise<CommandOutcome<readonly StudyRecord[]>> {
    return this.database.transact((tx) => {
      const allowed = this.allow(tx, ctx, "study:read", { tenantId: ctx.tenantId, siteId: null });
      if (allowed.outcome !== "allowed") {
        return allowed;
      }
      return { outcome: "applied", value: tx.listStudies(ctx.tenantId) };
    });
  }

  getStudyOverview(
    ctx: TrustedExecutionContext,
    studyId: string,
  ): Promise<CommandOutcome<{ study: StudyRecord; sites: readonly SiteRecord[] }>> {
    const id = parseStudyIdArgument(studyId);
    if (id === null) {
      return this.rejected();
    }
    return this.database.transact((tx) => {
      const allowed = this.allow(tx, ctx, "study:read", { tenantId: ctx.tenantId, siteId: null });
      if (allowed.outcome !== "allowed") {
        return allowed;
      }
      const study = tx.findStudy(ctx.tenantId, id);
      if (study === null) {
        return this.deny(tx, ctx, "study_read", "not_found");
      }
      return { outcome: "applied", value: { study, sites: tx.listSites(ctx.tenantId, study.id) } };
    });
  }

  getSiteExecution(
    ctx: TrustedExecutionContext,
    siteId: string,
    amendmentId: string,
  ): Promise<CommandOutcome<SiteExecutionView>> {
    const ids = parseSiteAndAmendment(siteId, amendmentId);
    if (ids === null) {
      return this.rejected();
    }
    return this.database.transact((tx) => {
      const allowed = this.allow(tx, ctx, "site:read", {
        tenantId: ctx.tenantId,
        siteId: ctx.siteId,
      });
      if (allowed.outcome !== "allowed") {
        return allowed;
      }
      const site = tx.findSite(ctx.tenantId, siteId);
      const amendment = tx.findAmendment(ctx.tenantId, amendmentId);
      if (
        site === null ||
        amendment === null ||
        site.id !== ctx.siteId ||
        site.studyId !== amendment.studyId
      ) {
        return this.deny(tx, ctx, "site_read", "not_found");
      }
      const plan = tx.findPlan(ctx.tenantId, amendment.id);
      const tasks = tx.listTasks(ctx.tenantId, site.id, amendmentId);
      const evidence = tasks
        .map((task) => tx.findEvidenceForTask(ctx.tenantId, task.id))
        .filter((item): item is EvidenceRecord => item !== null);
      return {
        outcome: "applied",
        value: {
          site,
          tasks,
          evidence,
          obligations: plan?.obligations ?? [],
          activation: tx.latestActivation(ctx.tenantId, site.id, amendmentId),
        },
      };
    });
  }

  describePortfolio(ctx: TrustedExecutionContext): Promise<CommandOutcome<PortfolioSnapshot>> {
    return this.database.transact((tx) => {
      const allowed = this.allow(tx, ctx, "study:read", { tenantId: ctx.tenantId, siteId: null });
      if (allowed.outcome !== "allowed") {
        return allowed;
      }
      const studies = tx.listStudies(ctx.tenantId).map((study) => {
        const sites = tx.listSites(ctx.tenantId, study.id);
        const amendments = tx
          .listAmendments(ctx.tenantId)
          .filter((item) => item.studyId === study.id);
        let outstandingTasks = 0;
        let awaitingReview = 0;
        let readySites = 0;
        let blockedSites = 0;
        const siteViews = sites.map((site) => {
          let ready = amendments.length > 0;
          for (const amendment of amendments) {
            const plan = tx.findPlan(ctx.tenantId, amendment.id);
            const tasks = tx.listTasks(ctx.tenantId, site.id, amendment.id);
            for (const task of tasks) {
              const evidence = tx.findEvidenceForTask(ctx.tenantId, task.id);
              if (evidence?.state === "submitted") {
                awaitingReview += 1;
              }
              if (evidence?.state !== "accepted") {
                outstandingTasks += 1;
              }
            }
            if (plan === null || plan.status !== "approved") {
              ready = false;
              continue;
            }
            const view = this.readinessView(tx, ctx.tenantId, site.id, amendment.id, plan);
            if (view === null || view.outcome !== "ready") {
              ready = false;
            }
          }
          if (ready) {
            readySites += 1;
          } else {
            blockedSites += 1;
          }
          return { site, readiness: ready ? ("ready" as const) : ("not_ready" as const) };
        });
        const activity = tx.listAudits(ctx.tenantId, 0, 100);
        const latest = activity.length === 0 ? null : activity[activity.length - 1];
        return {
          study,
          siteCount: sites.length,
          amendmentCount: amendments.length,
          outstandingTasks,
          awaitingReview,
          readySites,
          blockedSites,
          latestActivity: latest ?? null,
          sites: siteViews,
        };
      });
      return { outcome: "applied", value: { studies } };
    });
  }

  getStudyWorkspace(
    ctx: TrustedExecutionContext,
    studyId: string,
  ): Promise<CommandOutcome<StudyWorkspace>> {
    const id = parseStudyIdArgument(studyId);
    if (id === null) {
      return this.rejected();
    }
    return this.database.transact((tx) => {
      const allowed = this.allow(tx, ctx, "study:read", { tenantId: ctx.tenantId, siteId: null });
      if (allowed.outcome !== "allowed") {
        return allowed;
      }
      const study = tx.findStudy(ctx.tenantId, id);
      if (study === null) {
        return this.deny(tx, ctx, "study_read", "not_found");
      }
      const amendments = tx
        .listAmendments(ctx.tenantId)
        .filter((item) => item.studyId === study.id)
        .map((amendment) => ({
          amendment,
          plan: tx.findPlan(ctx.tenantId, amendment.id),
        }));
      return {
        outcome: "applied",
        value: {
          study,
          sites: tx.listSites(ctx.tenantId, study.id),
          protocols: tx.listProtocols(ctx.tenantId, study.id),
          amendments,
          recentActivity: tx.listAudits(ctx.tenantId, 0, 20),
        },
      };
    });
  }

  listAmendments(
    ctx: TrustedExecutionContext,
  ): Promise<CommandOutcome<readonly AmendmentRecord[]>> {
    return this.database.transact((tx) => {
      const allowed = this.allow(tx, ctx, "study:read", { tenantId: ctx.tenantId, siteId: null });
      if (allowed.outcome !== "allowed") {
        return allowed;
      }
      return { outcome: "applied", value: tx.listAmendments(ctx.tenantId) };
    });
  }

  getAmendmentStatus(
    ctx: TrustedExecutionContext,
    amendmentId: string,
  ): Promise<CommandOutcome<{ amendment: AmendmentRecord; plan: PlanRecord | null }>> {
    const parsedAmendment = parseAmendmentId(amendmentId);
    if (!parsedAmendment.ok) {
      return this.rejected();
    }
    return this.database.transact((tx) => {
      const allowed = this.allow(tx, ctx, "study:read", {
        tenantId: ctx.tenantId,
        siteId: null,
      });
      if (allowed.outcome !== "allowed") {
        return allowed;
      }
      const amendment = tx.findAmendment(ctx.tenantId, amendmentId);
      if (amendment === null) {
        return this.deny(tx, ctx, "amendment_read", "not_found");
      }
      return {
        outcome: "applied",
        value: { amendment, plan: tx.findPlan(ctx.tenantId, amendment.id) },
      };
    });
  }

  getAuditHistory(
    ctx: TrustedExecutionContext,
    offset: number,
    limit: number,
  ): Promise<CommandOutcome<readonly AuditEventView[]>> {
    const page = parsePage(offset, limit);
    if (page === null) {
      return this.rejected();
    }
    return this.database.transact((tx) => {
      const allowed = this.allow(tx, ctx, "study:read", { tenantId: ctx.tenantId, siteId: null });
      if (allowed.outcome !== "allowed") {
        return allowed;
      }
      return { outcome: "applied", value: tx.listAudits(ctx.tenantId, page.offset, page.limit) };
    });
  }

  private review(
    ctx: TrustedExecutionContext,
    request: ReviewEvidenceRequest,
    operation: "accept" | "reject",
    permission: "evidence:accept" | "evidence:reject",
  ): Promise<CommandOutcome<EvidenceRecord>> {
    if (!Number.isInteger(request.expectedVersion) || request.expectedVersion < 0) {
      return this.database.transact((tx) => this.deny(tx, ctx, operation, "invalid_input"));
    }
    return this.mutate(
      ctx,
      request.idempotencyKey,
      permission,
      fingerprint({
        evidenceId: request.evidenceId,
        expectedVersion: request.expectedVersion,
        operation,
        reasonCode: request.reasonCode ?? null,
      }),
      (tx) => {
        const evidence = tx.findEvidence(ctx.tenantId, request.evidenceId);
        return evidence === null ? null : { tenantId: evidence.tenantId, siteId: evidence.siteId };
      },
      (evidence) => evidence.id,
      (tx, replay) => {
        if (replay !== null) {
          const found = tx.findEvidence(ctx.tenantId, replay);
          if (found) {
            return { outcome: "duplicate", value: found };
          }
        }
        const evidence = tx.findEvidence(ctx.tenantId, request.evidenceId);
        if (evidence === null) {
          return this.deny(tx, ctx, operation, "not_found");
        }
        if (evidence.submittedBy === ctx.actorId) {
          return this.deny(tx, ctx, operation, "self_review");
        }
        const task = tx.findTask(ctx.tenantId, evidence.taskId);
        if (task === null) {
          return this.deny(tx, ctx, operation, "not_found");
        }
        const allowed = this.allow(tx, ctx, permission, {
          tenantId: evidence.tenantId,
          siteId: evidence.siteId,
        });
        if (allowed.outcome !== "allowed") {
          return allowed;
        }
        if (evidence.version !== request.expectedVersion) {
          this.audit(
            tx,
            ctx,
            operation,
            evidence.id,
            evidence.siteId,
            "conflict",
            "conflict",
            evidence.version,
            evidence.version,
          );
          return { outcome: "conflict", code: "conflict" };
        }
        return this.transitionEvidence(
          tx,
          ctx,
          task,
          operation,
          request.reasonCode ?? null,
          request.idempotencyKey,
          evidence,
        );
      },
    );
  }

  private activation(
    ctx: TrustedExecutionContext,
    request: ActivationRequest,
    decision: "activate" | "decline",
  ): Promise<CommandOutcome<ActivationRecord>> {
    if (
      !Number.isInteger(request.expectedSiteVersion) ||
      request.expectedSiteVersion < 0 ||
      !CODE.test(request.reasonCode)
    ) {
      return this.database.transact((tx) => this.deny(tx, ctx, decision, "invalid_input"));
    }
    return this.mutate(
      ctx,
      request.idempotencyKey,
      "site:activate",
      fingerprint({
        siteId: request.siteId,
        amendmentId: request.amendmentId,
        expectedSiteVersion: request.expectedSiteVersion,
        decision,
        reasonCode: request.reasonCode,
      }),
      (tx) => {
        const site = tx.findSite(ctx.tenantId, request.siteId);
        const amendment = tx.findAmendment(ctx.tenantId, request.amendmentId);
        if (site === null || amendment === null || site.studyId !== amendment.studyId) {
          return null;
        }
        return { tenantId: site.tenantId, siteId: site.id };
      },
      (activation) => activation.id,
      (tx, replay) => {
        if (replay !== null) {
          const found = tx.latestActivation(ctx.tenantId, request.siteId, request.amendmentId);
          if (found?.id === replay) {
            return { outcome: "duplicate", value: found };
          }
        }
        const site = tx.findSite(ctx.tenantId, request.siteId);
        const amendment = tx.findAmendment(ctx.tenantId, request.amendmentId);
        const plan = amendment === null ? null : tx.findPlan(ctx.tenantId, amendment.id);
        if (
          site === null ||
          amendment === null ||
          plan === null ||
          site.studyId !== amendment.studyId
        ) {
          return this.deny(tx, ctx, decision, "not_found");
        }
        const allowed = this.allow(tx, ctx, "site:activate", {
          tenantId: site.tenantId,
          siteId: site.id,
        });
        if (allowed.outcome !== "allowed") {
          return allowed;
        }
        if (site.version !== request.expectedSiteVersion) {
          this.audit(
            tx,
            ctx,
            decision,
            site.id,
            site.id,
            "conflict",
            "conflict",
            site.version,
            site.version,
          );
          return { outcome: "conflict", code: "conflict" };
        }
        const report = this.readinessFor(tx, ctx.tenantId, site.id, amendment.id, plan);
        if (!report.ok) {
          return this.deny(tx, ctx, decision, report.error.code);
        }
        const ruling = decideActivation({
          actor: ctx.actorType,
          decision,
          readiness: report.value.outcome,
        });
        if (!ruling.authorized) {
          return this.deny(tx, ctx, decision, ruling.reason);
        }
        const record: ActivationRecord = {
          id: tx.nextId("actv"),
          tenantId: site.tenantId,
          studyId: site.studyId,
          siteId: site.id,
          amendmentId: amendment.id,
          decision,
          readiness: report.value.outcome,
          actorId: ctx.actorId,
          reasonCode: request.reasonCode,
          version: 1,
          createdAt: this.clock.now(),
        };
        tx.insertActivation(record);
        if (decision === "activate") {
          tx.saveSite({ ...site, status: "activated", version: site.version + 1 });
        }
        this.audit(
          tx,
          ctx,
          decision,
          record.id,
          site.id,
          "applied",
          "applied",
          site.version,
          decision === "activate" ? site.version + 1 : site.version,
        );
        return this.applied(record);
      },
    );
  }

  private transitionEvidence(
    tx: UnitOfWork,
    ctx: TrustedExecutionContext,
    task: TaskRecord,
    operation: "submit" | "accept" | "reject",
    reasonCode: string | null,
    idempotencyKey: string,
    existing?: EvidenceRecord,
  ): CommandOutcome<EvidenceRecord> {
    const current = existing ?? tx.findEvidenceForTask(ctx.tenantId, task.id);
    const baseline: EvidenceRecord = current ?? {
      id: tx.nextId("evdn"),
      tenantId: task.tenantId,
      siteId: task.siteId,
      taskId: task.id,
      state: "absent",
      version: 0,
      submittedBy: null,
      reviewedBy: null,
      rejectionReason: null,
    };
    const decision = decideVersionedEvidenceCommand({
      currentState: baseline.state,
      currentVersion: baseline.version,
      expectedVersion: baseline.version,
      operation,
      idempotencyKey,
      seenIdempotencyKeys: [],
    });
    if (!decision.ok || decision.value.outcome === "invalid_transition") {
      this.audit(
        tx,
        ctx,
        operation,
        baseline.id,
        task.siteId,
        "invalid_transition",
        "invalid_transition",
        baseline.version,
        baseline.version,
      );
      return { outcome: "invalid_transition" };
    }
    if (decision.value.outcome !== "applied") {
      return { outcome: "conflict", code: "conflict" };
    }
    const next: EvidenceRecord = {
      ...baseline,
      state: decision.value.state,
      version: decision.value.version,
      submittedBy: operation === "submit" ? ctx.actorId : baseline.submittedBy,
      reviewedBy: operation === "submit" ? null : ctx.actorId,
      rejectionReason: operation === "reject" ? reasonCode : null,
    };
    if (current === null) {
      tx.insertEvidence(next);
    } else {
      tx.saveEvidence(next);
    }
    this.audit(
      tx,
      ctx,
      operation,
      next.id,
      task.siteId,
      "applied",
      "applied",
      baseline.version,
      next.version,
    );
    return { outcome: "applied", value: next };
  }

  private readinessFor(
    tx: UnitOfWork,
    tenantId: string,
    siteId: string,
    amendmentId: string,
    plan: PlanRecord,
  ) {
    return evaluateReadiness(this.requirementInputs(tx, tenantId, siteId, amendmentId, plan));
  }

  private readinessView(
    tx: UnitOfWork,
    tenantId: string,
    siteId: string,
    amendmentId: string,
    plan: PlanRecord,
  ): ReadinessView | null {
    const requirements = this.requirementInputs(tx, tenantId, siteId, amendmentId, plan);
    const report = evaluateReadiness(requirements);
    if (!report.ok) {
      return null;
    }
    let awaitingReview = 0;
    const optionalOutstanding: { key: string; state: "unsatisfied" }[] = [];
    for (const requirement of requirements) {
      const task = tx.findTaskByKey(tenantId, siteId, amendmentId, requirement.key);
      const evidence = task === null ? null : tx.findEvidenceForTask(tenantId, task.id);
      if (evidence?.state === "submitted") {
        awaitingReview += 1;
      }
      if (!requirement.mandatory && requirement.state !== "satisfied") {
        optionalOutstanding.push({ key: requirement.key, state: "unsatisfied" });
      }
    }
    return {
      outcome: report.value.outcome,
      blockers: report.value.blockers,
      optionalOutstanding,
      awaitingReview,
      evaluatedAt: this.clock.now(),
    };
  }

  private requirementInputs(
    tx: UnitOfWork,
    tenantId: string,
    siteId: string,
    amendmentId: string,
    plan: PlanRecord,
  ): { key: string; mandatory: boolean; state: "satisfied" | "unsatisfied" }[] {
    return plan.obligations.map((obligation) => {
      const task = tx.findTaskByKey(tenantId, siteId, amendmentId, obligation.code);
      const evidence = task === null ? null : tx.findEvidenceForTask(tenantId, task.id);
      return {
        key: obligation.code,
        mandatory: obligation.mandatory,
        state: evidence?.state === "accepted" ? "satisfied" : "unsatisfied",
      };
    });
  }

  private rejected<T>(): Promise<CommandOutcome<T>> {
    return Promise.resolve({ outcome: "denied", code: "invalid_input" });
  }

  private mutate<T>(
    ctx: TrustedExecutionContext,
    idempotencyKey: string,
    permission: Permission,
    requestFingerprint: string,
    resolveTarget: (tx: UnitOfWork) => { tenantId: string; siteId: string | null } | null,
    entityId: (value: T) => string,
    work: (tx: UnitOfWork, replayId: string | null) => CommandOutcome<T>,
  ): Promise<CommandOutcome<T>> {
    if (!IDEMPOTENCY.test(idempotencyKey)) {
      return this.database.transact((tx) => this.deny(tx, ctx, permission, "invalid_input"));
    }
    return this.database.transact((tx) => {
      const gate = this.allow(tx, ctx, permission, {
        tenantId: ctx.tenantId,
        siteId: ctx.siteId,
      });
      if (gate.outcome !== "allowed") {
        return gate;
      }
      const target = resolveTarget(tx);
      if (
        target === null ||
        target.tenantId !== ctx.tenantId ||
        (target.siteId !== null && target.siteId !== ctx.siteId)
      ) {
        return this.deny(tx, ctx, permission, "not_found");
      }
      const existing = tx.findIdempotency(ctx.tenantId, idempotencyKey);
      if (existing !== null) {
        if (
          existing.actorId !== ctx.actorId ||
          existing.commandType !== permission ||
          existing.fingerprint !== requestFingerprint
        ) {
          this.audit(
            tx,
            ctx,
            permission,
            "idempotency",
            target.siteId,
            "conflict",
            "idempotency_key_reused",
            null,
            null,
          );
          return { outcome: "conflict", code: "idempotency_key_reused" };
        }
        this.audit(
          tx,
          ctx,
          permission,
          existing.entityId ?? idempotencyKey,
          target.siteId,
          "duplicate",
          "duplicate",
          null,
          null,
        );
        return work(tx, existing.entityId);
      }
      const result = work(tx, null);
      if (result.outcome === "applied") {
        tx.saveIdempotency({
          key: idempotencyKey,
          tenantId: ctx.tenantId,
          actorId: ctx.actorId,
          commandType: permission,
          fingerprint: requestFingerprint,
          outcome: "applied",
          entityId: entityId(result.value),
          correlationId: ctx.correlationId,
          createdAt: this.clock.now(),
        });
      }
      return result;
    });
  }

  private allow(
    tx: UnitOfWork,
    ctx: TrustedExecutionContext,
    permission: Permission,
    target: { tenantId: string; siteId: string | null },
  ): { outcome: "allowed" } | CommandOutcome<never> {
    const decision = authorizeTrustedCommand(
      {
        actorId: ctx.actorId,
        actorType: ctx.actorType,
        tenantId: ctx.tenantId,
        siteId: ctx.siteId,
        permissions: ctx.permissions,
        commandId: tx.nextId("cmd"),
        correlationId: ctx.correlationId,
      },
      target,
      permission,
    );
    if (!decision.ok) {
      return this.deny(tx, ctx, permission, decision.error.code);
    }
    return { outcome: "allowed" };
  }

  private deny(
    tx: UnitOfWork,
    ctx: TrustedExecutionContext,
    operation: string,
    code: string,
  ): CommandOutcome<never> {
    this.audit(tx, ctx, operation, "none", ctx.siteId, "denied", code, null, null);
    return { outcome: "denied", code };
  }

  private applied<T>(value: T): CommandOutcome<T> {
    return { outcome: "applied", value };
  }

  private audit(
    tx: UnitOfWork,
    ctx: TrustedExecutionContext,
    operation: string,
    targetEntity: string,
    siteId: string | null,
    outcome: AuditOutcome,
    reasonCode: string,
    previousVersion: number | null,
    resultingVersion: number | null,
  ): void {
    const event = createAuditEvent({
      eventId: tx.nextId("evt"),
      tenantId: ctx.tenantId,
      siteId,
      actorId: ctx.actorId,
      commandId: tx.nextId("cmd"),
      operation: tokenReason(operation),
      targetEntity: tokenReason(targetEntity),
      previousVersion,
      resultingVersion,
      outcome,
      reasonCode: tokenReason(reasonCode),
      timestamp: this.clock.now(),
    });
    if (!event.ok) {
      throw new Error(`audit_rejected:${event.error.code}`);
    }
    tx.appendAudit(event.value);
  }
}

function tokenReason(code: string): string {
  const normalized = code.replaceAll(":", "_");
  return normalized.length >= 8 ? normalized : `code_${normalized}`;
}

type AuditEventView = ReturnType<UnitOfWork["listAudits"]>[number];
