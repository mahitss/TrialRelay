import { err, ok, type Result } from "./result.ts";

export const evidenceStates = ["absent", "submitted", "accepted", "rejected"] as const;
export const evidenceOperations = ["submit", "accept", "reject"] as const;

export type EvidenceState = (typeof evidenceStates)[number];
export type EvidenceOperation = (typeof evidenceOperations)[number];

const evidenceStateSet: ReadonlySet<string> = new Set(evidenceStates);
const evidenceOperationSet: ReadonlySet<string> = new Set(evidenceOperations);

function isEvidenceState(value: string): value is EvidenceState {
  return evidenceStateSet.has(value);
}

/** A stored evidence row is never `absent`. Absence is the lack of a row. */
export function isStoredEvidenceState(value: unknown): value is Exclude<EvidenceState, "absent"> {
  return typeof value === "string" && value !== "absent" && evidenceStateSet.has(value);
}

function isEvidenceOperation(value: string): value is EvidenceOperation {
  return evidenceOperationSet.has(value);
}

/**
 * Evidence submission and acceptance are different operations.
 * Acceptance is reachable only from `submitted`.
 * An accepted record has no further transition in this foundation.
 * A rejected record can be submitted again. It cannot be accepted
 * without a new submission.
 */
export function applyEvidenceOperation(state: unknown, operation: unknown): Result<EvidenceState> {
  if (typeof state !== "string" || typeof operation !== "string") {
    return err("invalid_transition", "Evidence state and operation must be strings.");
  }

  if (!isEvidenceState(state) || !isEvidenceOperation(operation)) {
    return err("invalid_transition", "Unrecognized evidence state or operation.");
  }

  const next = nextEvidenceState(state, operation);
  if (next === undefined) {
    return err("invalid_transition", `Cannot ${operation} evidence from state ${state}.`);
  }

  return ok(next);
}

/**
 * Only accepted evidence can satisfy an obligation.
 * Submitted, rejected, and absent evidence do not.
 * Any other value fails closed. This does not review or authenticate anything.
 */
export function evidenceSatisfiesObligation(state: unknown): boolean {
  return state === "accepted";
}

function nextEvidenceState(
  state: EvidenceState,
  operation: EvidenceOperation,
): EvidenceState | undefined {
  switch (state) {
    case "absent":
      return operation === "submit" ? "submitted" : undefined;
    case "submitted":
      if (operation === "accept") {
        return "accepted";
      }
      if (operation === "reject") {
        return "rejected";
      }
      return undefined;
    case "rejected":
      return operation === "submit" ? "submitted" : undefined;
    case "accepted":
      return undefined;
    default:
      return assertNever(state);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected evidence state: ${JSON.stringify(value)}`);
}
