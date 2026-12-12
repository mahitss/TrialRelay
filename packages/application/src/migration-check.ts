import { verifyAuditChain } from "./audit-integrity.ts";
import { validateOperationalState } from "./state-validation.ts";

export interface MigrationAssessment {
  readonly ok: boolean;
  readonly reasons: readonly string[];
}

/**
 * Read-only check for a future cutover. It does not write a destination
 * and it does not treat a valid local chain as an independent audit proof.
 */
export function assessMigrationSource(state: unknown): MigrationAssessment {
  const validated = validateOperationalState(state);
  if (!validated.ok) {
    return {
      ok: false,
      reasons: validated.issues.map((issue) => `${issue.collection}:${issue.message}`),
    };
  }
  const chain = verifyAuditChain(validated.value.audits, validated.value.auditIntegrity);
  if (chain !== null) {
    return { ok: false, reasons: [chain.code] };
  }
  return { ok: true, reasons: [] };
}
