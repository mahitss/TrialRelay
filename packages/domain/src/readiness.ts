import { err, ok, type Result } from "./result.ts";

export const requirementStates = ["satisfied", "unsatisfied", "waived", "unknown"] as const;

export type RequirementState = (typeof requirementStates)[number];

const requirementStateSet: ReadonlySet<string> = new Set(requirementStates);

function isRequirementState(value: string): value is RequirementState {
  return requirementStateSet.has(value);
}

const REQUIREMENT_KEY_PATTERN = /^[a-z][a-z0-9_-]{1,63}$/;

export interface RequirementAssessmentInput {
  readonly key: unknown;
  readonly mandatory: unknown;
  readonly state: unknown;
}

export type ReadinessOutcome = "ready" | "not_ready";

export type ReadinessBlocker =
  | { readonly scope: "plan"; readonly reason: "no_requirements" }
  | {
      readonly scope: "requirement";
      readonly key: string;
      readonly reason: "unsatisfied" | "unknown" | "unrecognized_state" | "waiver_unverified";
    };

export interface ReadinessReport {
  readonly outcome: ReadinessOutcome;
  readonly blockers: readonly ReadinessBlocker[];
}

interface ValidRequirement {
  readonly key: string;
  readonly mandatory: boolean;
  readonly state: string;
}

/**
 * Deterministic readiness policy.
 *
 * An empty plan is not ready. A mandatory requirement blocks when it is
 * unsatisfied, explicitly unknown, waived, or an unrecognized string.
 * `waived` is a known state, and it does not satisfy a mandatory requirement.
 * No waiver record is accepted on this input. Extra fields such as an actor
 * name or a waiver id are ignored. A validated waiver workflow does not exist
 * yet, so mandatory waivers fail closed.
 *
 * An optional requirement blocks only when its state string is unrecognized,
 * because an uninterpretable value cannot be treated as harmless. Explicit
 * unknown or waived on an optional requirement does not block.
 *
 * This function evaluates structured input. It does not authenticate callers.
 */
export function evaluateReadiness(
  requirements: readonly RequirementAssessmentInput[],
): Result<ReadinessReport> {
  if (requirements.length === 0) {
    return ok({
      outcome: "not_ready",
      blockers: [{ scope: "plan", reason: "no_requirements" }],
    });
  }

  const parsed: ValidRequirement[] = [];
  const seen = new Set<string>();

  for (const requirement of requirements) {
    if (typeof requirement.key !== "string" || !REQUIREMENT_KEY_PATTERN.test(requirement.key)) {
      return err(
        "invalid_requirement",
        "Requirement key must be 2 to 64 characters, start with a letter, and use lowercase letters, digits, hyphens, or underscores.",
      );
    }

    if (typeof requirement.mandatory !== "boolean") {
      return err("invalid_requirement", "Requirement mandatory flag must be a boolean.");
    }

    if (typeof requirement.state !== "string") {
      return err("invalid_requirement", "Requirement state must be a string.");
    }

    if (seen.has(requirement.key)) {
      return err("invalid_requirement", "Requirement keys must be unique within a plan.");
    }

    seen.add(requirement.key);
    parsed.push({
      key: requirement.key,
      mandatory: requirement.mandatory,
      state: requirement.state,
    });
  }

  const blockers: ReadinessBlocker[] = [];

  for (const requirement of parsed) {
    const blocker = blockerFor(requirement);
    if (blocker) {
      blockers.push(blocker);
    }
  }

  blockers.sort((left, right) => blockerRank(left).localeCompare(blockerRank(right)));

  return ok({
    outcome: blockers.length === 0 ? "ready" : "not_ready",
    blockers,
  });
}

function blockerFor(requirement: ValidRequirement): ReadinessBlocker | undefined {
  if (!isRequirementState(requirement.state)) {
    return {
      scope: "requirement",
      key: requirement.key,
      reason: "unrecognized_state",
    };
  }

  if (!requirement.mandatory) {
    return undefined;
  }

  switch (requirement.state) {
    case "satisfied":
      return undefined;
    case "waived":
      return { scope: "requirement", key: requirement.key, reason: "waiver_unverified" };
    case "unknown":
      return { scope: "requirement", key: requirement.key, reason: "unknown" };
    case "unsatisfied":
      return { scope: "requirement", key: requirement.key, reason: "unsatisfied" };
    default:
      return assertNever(requirement.state);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected requirement state: ${JSON.stringify(value)}`);
}

function blockerRank(blocker: ReadinessBlocker): string {
  if (blocker.scope === "plan") {
    return `0:${blocker.reason}`;
  }

  return `1:${blocker.key}:${blocker.reason}`;
}
