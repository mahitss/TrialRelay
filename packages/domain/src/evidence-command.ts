import { applyEvidenceOperation, type EvidenceOperation, type EvidenceState } from "./evidence.ts";
import { isIdempotencyKey } from "./identifiers.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * Describes the result a future storage adapter must commit atomically.
 * Calling this function twice does not prove that two writers were serialized.
 */

export interface VersionedEvidenceCommand {
  readonly currentState: EvidenceState;
  readonly currentVersion: number;
  readonly expectedVersion: number;
  readonly operation: EvidenceOperation;
  readonly idempotencyKey: string;
  readonly seenIdempotencyKeys: readonly string[];
}

export type VersionedEvidenceDecision =
  | {
      readonly outcome: "applied";
      readonly state: EvidenceState;
      readonly version: number;
    }
  | {
      readonly outcome: "duplicate";
      readonly state: EvidenceState;
      readonly version: number;
    }
  | {
      readonly outcome: "conflict";
      readonly currentVersion: number;
    }
  | {
      readonly outcome: "invalid_transition";
      readonly state: EvidenceState;
      readonly version: number;
    };

export function decideVersionedEvidenceCommand(
  command: VersionedEvidenceCommand,
): Result<VersionedEvidenceDecision> {
  if (!Number.isInteger(command.currentVersion) || command.currentVersion < 0) {
    return err("invalid_version", "The current evidence version must be a non-negative integer.");
  }
  if (!Number.isInteger(command.expectedVersion) || command.expectedVersion < 0) {
    return err("invalid_version", "The expected evidence version must be a non-negative integer.");
  }
  if (!isIdempotencyKey(command.idempotencyKey)) {
    return err("invalid_idempotency_key", "The idempotency key must be a synthetic token.");
  }

  if (command.seenIdempotencyKeys.includes(command.idempotencyKey)) {
    return ok({
      outcome: "duplicate",
      state: command.currentState,
      version: command.currentVersion,
    });
  }

  if (command.expectedVersion !== command.currentVersion) {
    return ok({
      outcome: "conflict",
      currentVersion: command.currentVersion,
    });
  }

  const transition = applyEvidenceOperation(command.currentState, command.operation);
  if (!transition.ok) {
    return ok({
      outcome: "invalid_transition",
      state: command.currentState,
      version: command.currentVersion,
    });
  }

  return ok({
    outcome: "applied",
    state: transition.value,
    version: command.currentVersion + 1,
  });
}
