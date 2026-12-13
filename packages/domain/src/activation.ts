const actorKinds = ["human", "ai", "system"] as const;
export const activationDecisions = ["activate", "decline"] as const;
export const readinessOutcomes = ["ready", "not_ready"] as const;

export type ActorKind = (typeof actorKinds)[number];
export type ActivationDecision = (typeof activationDecisions)[number];

const actorKindSet: ReadonlySet<string> = new Set(actorKinds);
const activationDecisionSet: ReadonlySet<string> = new Set(activationDecisions);
const readinessOutcomeSet: ReadonlySet<string> = new Set(readinessOutcomes);

export function isActivationDecision(value: unknown): value is ActivationDecision {
  return typeof value === "string" && activationDecisionSet.has(value);
}

export function isReadinessOutcome(value: unknown): value is (typeof readinessOutcomes)[number] {
  return typeof value === "string" && readinessOutcomeSet.has(value);
}

export interface ActivationRequest {
  readonly actor: unknown;
  readonly decision: unknown;
  readonly readiness: unknown;
}

export interface ActivationRuling {
  readonly authorized: boolean;
  readonly reason:
    | "human_activation"
    | "human_decline"
    | "non_human_actor"
    | "not_ready"
    | "unrecognized_activation_input";
}

/**
 * Activation policy. Only a human actor may record a decision.
 * Activation is authorized only when readiness is already `ready`.
 * A human may decline whether or not the plan is ready.
 * Unrecognized actor, decision, or readiness values are denied.
 *
 * Passing actor `human` is not authentication. A future Forge resolver must
 * derive the actor kind from the platform principal. Client-supplied actor
 * fields are untrusted. This function does not validate waivers and must not
 * be used to clear a mandatory requirement.
 */
export function decideActivation(request: ActivationRequest): ActivationRuling {
  if (
    typeof request.actor !== "string" ||
    typeof request.decision !== "string" ||
    typeof request.readiness !== "string" ||
    !actorKindSet.has(request.actor) ||
    !activationDecisionSet.has(request.decision) ||
    !readinessOutcomeSet.has(request.readiness)
  ) {
    return { authorized: false, reason: "unrecognized_activation_input" };
  }

  if (request.actor !== "human") {
    return { authorized: false, reason: "non_human_actor" };
  }

  if (request.decision === "decline") {
    return { authorized: true, reason: "human_decline" };
  }

  if (request.readiness !== "ready") {
    return { authorized: false, reason: "not_ready" };
  }

  return { authorized: true, reason: "human_activation" };
}
