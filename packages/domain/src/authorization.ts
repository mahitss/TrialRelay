import { assertSameTenant, parseSiteId, parseTenantId } from "./identifiers.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * Policy over a context the server claims it derived.
 * A value of this type is not proof that Forge authenticated anyone.
 */

export const actorTypes = ["human", "ai", "system"] as const;
export type ActorType = (typeof actorTypes)[number];

export const permissions = [
  "study:read",
  "study:create",
  "site:read",
  "site:register",
  "protocol:register",
  "amendment:register",
  "plan:write",
  "plan:approve",
  "task:generate",
  "evidence:submit",
  "evidence:accept",
  "evidence:reject",
  "site:activate",
] as const;
export type Permission = (typeof permissions)[number];

export const roles = [
  "study_reader",
  "study_operator",
  "site_registrar",
  "site_contributor",
  "evidence_reviewer",
  "activation_authority",
] as const;
export type Role = (typeof roles)[number];

const humanOnlyPermissions: ReadonlySet<Permission> = new Set([
  "study:create",
  "site:register",
  "protocol:register",
  "amendment:register",
  "plan:write",
  "plan:approve",
  "task:generate",
  "evidence:submit",
  "evidence:accept",
  "evidence:reject",
  "site:activate",
]);

const siteScopedPermissions: ReadonlySet<Permission> = new Set([
  "site:read",
  "evidence:submit",
  "evidence:accept",
  "evidence:reject",
  "site:activate",
]);

const rolePermissionMap: Record<Role, readonly Permission[]> = {
  study_reader: ["study:read"],
  study_operator: [
    "study:read",
    "study:create",
    "protocol:register",
    "amendment:register",
    "plan:write",
    "plan:approve",
    "task:generate",
  ],
  site_registrar: ["site:register", "site:read"],
  site_contributor: ["site:read", "evidence:submit"],
  evidence_reviewer: ["site:read", "evidence:accept", "evidence:reject"],
  activation_authority: ["site:read", "site:activate"],
};

const actorTypeSet: ReadonlySet<string> = new Set(actorTypes);
const permissionSet: ReadonlySet<string> = new Set(permissions);
const roleSet: ReadonlySet<string> = new Set(roles);
const TOKEN = /^[a-z][a-z0-9_:-]{7,63}$/;

export interface TrustedCommandContext {
  readonly actorId: string;
  readonly actorType: string;
  readonly tenantId: string;
  readonly siteId: string | null;
  readonly permissions: readonly string[];
  readonly commandId: string;
  readonly correlationId: string;
}

export interface CommandTarget {
  readonly tenantId: string;
  readonly siteId: string | null;
}

export interface PolicyAllowance {
  readonly decision: "policy_allowed";
  readonly actorId: string;
  readonly permission: Permission;
}

export function permissionsForRole(role: string): readonly Permission[] | null {
  if (!isRole(role)) {
    return null;
  }
  return rolePermissionMap[role];
}

function isRole(value: string): value is Role {
  return roleSet.has(value);
}

export function authorizeTrustedCommand(
  context: TrustedCommandContext | null,
  target: CommandTarget,
  permission: Permission,
): Result<PolicyAllowance> {
  if (context === null) {
    return err("missing_trusted_context", "A trusted command context is required.");
  }

  if (!isActorType(context.actorType) || !isToken(context.actorId)) {
    return err("invalid_actor", "The trusted actor is missing or not a recognized actor type.");
  }

  if (!isToken(context.commandId) || !isToken(context.correlationId)) {
    return err(
      "invalid_command",
      "Command and correlation identifiers must be server-issued tokens.",
    );
  }

  if (
    !permissionSet.has(permission) ||
    !context.permissions.every((entry) => permissionSet.has(entry))
  ) {
    return err("insufficient_permission", "The requested permission is not recognized.");
  }

  if (humanOnlyPermissions.has(permission) && context.actorType !== "human") {
    return err(
      "non_human_actor",
      "Review and activation require a human actor type on the trusted context.",
    );
  }

  if (!context.permissions.includes(permission)) {
    return err(
      "insufficient_permission",
      "The trusted context does not include the requested permission.",
    );
  }

  const tenant = assertSameTenant(context.tenantId, target.tenantId);
  if (!tenant.ok) {
    return err("tenant_mismatch", "The trusted tenant does not match the target tenant.");
  }

  if (siteScopedPermissions.has(permission) || target.siteId !== null) {
    const contextSite = context.siteId === null ? null : parseSiteId(context.siteId);
    const targetSite = target.siteId === null ? null : parseSiteId(target.siteId);
    if (
      contextSite === null ||
      targetSite === null ||
      !contextSite.ok ||
      !targetSite.ok ||
      contextSite.value !== targetSite.value
    ) {
      return err(
        "site_mismatch",
        "Site access does not match. Tenant equality does not grant site access.",
      );
    }
  }

  const trustedTenant = parseTenantId(context.tenantId);
  if (!trustedTenant.ok) {
    return err("tenant_mismatch", "The trusted tenant identifier is invalid.");
  }

  return ok({
    decision: "policy_allowed",
    actorId: context.actorId,
    permission,
  });
}

function isActorType(value: string): value is ActorType {
  return actorTypeSet.has(value);
}

function isToken(value: string): boolean {
  return TOKEN.test(value);
}
