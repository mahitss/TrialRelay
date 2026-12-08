import type { ActorType, Permission } from "@trialrelay/domain";

/**
 * Context a trusted adapter supplies to commands.
 * Do not build this from a public request body.
 */
export interface TrustedExecutionContext {
  readonly actorId: string;
  readonly actorType: ActorType;
  readonly tenantId: string;
  readonly siteId: string | null;
  readonly permissions: readonly Permission[];
  readonly correlationId: string;
}

/**
 * Local tests and the synthetic scenario only.
 * This factory does not authenticate a person and does not call Forge.
 */
export function createLocalTestExecutionContext(
  input: TrustedExecutionContext,
): TrustedExecutionContext {
  return {
    actorId: input.actorId,
    actorType: input.actorType,
    tenantId: input.tenantId,
    siteId: input.siteId,
    permissions: [...input.permissions],
    correlationId: input.correlationId,
  };
}
