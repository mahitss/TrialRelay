import { evaluateReadiness } from "@trialrelay/domain";

/**
 * Experiment-only check of a synthetic context object.
 * This module does not call Forge, authenticate a person, authorize a request,
 * persist data, or apply a business effect.
 * `fixturePreconditionsSatisfied` means the fixture's own checks passed.
 *
 * The domain readiness call receives no client input. An empty plan is not ready,
 * so this diagnostic cannot grant readiness.
 */

export type InvocationKind = "resolver" | "scheduled";

export interface TrustedContext {
  readonly invocation: InvocationKind;
  readonly accountId: string | null;
  readonly installationId: string | null;
  readonly cloudId: string | null;
  readonly environmentType: string | null;
}

export interface ClientPayload {
  readonly actor?: unknown;
  readonly accountId?: unknown;
  readonly tenantId?: unknown;
  readonly installationId?: unknown;
}

export interface DiagnosticInput {
  readonly trusted: TrustedContext;
  readonly payload: ClientPayload;
  readonly recordInstallationId: string | null;
  readonly operationId: string | null;
  readonly seenOperationIds: ReadonlySet<string>;
}

export interface DiagnosticDecision {
  /** True only when the synthetic fixture's own checks pass. This is not authentication. */
  readonly fixturePreconditionsSatisfied: boolean;
  readonly reason:
    | "resolver_fixture_preconditions_satisfied"
    | "missing_principal"
    | "automated_invocation"
    | "missing_installation"
    | "invalid_installation"
    | "installation_mismatch"
    | "duplicate_operation";
  readonly trustedAccountId: string | null;
  readonly trustedInstallationId: string | null;
  readonly serverTenantKey: string | null;
  readonly readiness: "not_ready";
}

const INSTALLATION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

export function diagnoseInvocation(input: DiagnosticInput): DiagnosticDecision {
  // The client payload is untrusted and must not influence this decision.
  // eslint-disable-next-line @typescript-eslint/no-meaningless-void-operator -- explicit discard of the untrusted payload
  void input.payload;
  const { trusted, recordInstallationId, operationId, seenOperationIds } = input;
  const installationId = normalizeInstallation(trusted.installationId);
  const accountId = normalizeAccount(trusted.accountId);
  const denied = (
    reason: DiagnosticDecision["reason"],
    trustedInstallationId: string | null,
  ): DiagnosticDecision => ({
    fixturePreconditionsSatisfied: false,
    reason,
    trustedAccountId: accountId,
    trustedInstallationId,
    serverTenantKey: trustedInstallationId === null ? null : tenantKey(trustedInstallationId),
    readiness: closedReadiness(),
  });

  if (operationId !== null && seenOperationIds.has(operationId)) {
    return denied("duplicate_operation", installationId);
  }

  if (trusted.invocation === "scheduled") {
    return denied("automated_invocation", installationId);
  }

  if (accountId === null) {
    return denied("missing_principal", installationId);
  }

  if (installationId === null) {
    return denied(
      trusted.installationId === null || trusted.installationId.trim() === ""
        ? "missing_installation"
        : "invalid_installation",
      null,
    );
  }

  if (recordInstallationId !== null && recordInstallationId !== installationId) {
    return denied("installation_mismatch", installationId);
  }

  return {
    fixturePreconditionsSatisfied: true,
    reason: "resolver_fixture_preconditions_satisfied",
    trustedAccountId: accountId,
    trustedInstallationId: installationId,
    serverTenantKey: tenantKey(installationId),
    readiness: closedReadiness(),
  };
}

function normalizeAccount(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length < 8 || trimmed.length > 128) {
    return null;
  }
  return trimmed;
}

function normalizeInstallation(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (!INSTALLATION_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function tenantKey(installationId: string): string {
  return `installation:${installationId}`;
}

function closedReadiness(): "not_ready" {
  const report = evaluateReadiness([]);
  if (!report.ok || report.value.outcome !== "not_ready") {
    return "not_ready";
  }
  return report.value.outcome;
}
