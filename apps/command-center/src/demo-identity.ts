import { permissionsForRole } from "@trialrelay/domain";
import {
  createLocalTestExecutionContext,
  type TrustedExecutionContext,
} from "@trialrelay/application";

/**
 * Server-owned synthetic fixtures. The browser may name one of these keys.
 * It cannot supply an actor id, tenant, or permission list.
 */
export const DEMO_TENANT = "tnt_demotenant01";

const catalog = {
  operator: { role: "study_operator", actorId: "actr_operator01", actorType: "human", site: null },
  registrar: { role: "site_registrar", actorId: "actr_registra01", actorType: "human", site: null },
  reader: { role: "study_reader", actorId: "actr_reader0001", actorType: "human", site: null },
  contributor_north: {
    role: "site_contributor",
    actorId: "actr_contrib001",
    actorType: "human",
    site: "north",
  },
  reviewer_north: {
    role: "evidence_reviewer",
    actorId: "actr_reviewer01",
    actorType: "human",
    site: "north",
  },
  activator_north: {
    role: "activation_authority",
    actorId: "actr_activator1",
    actorType: "human",
    site: "north",
  },
  contributor_south: {
    role: "site_contributor",
    actorId: "actr_contrib002",
    actorType: "human",
    site: "south",
  },
  reviewer_south: {
    role: "evidence_reviewer",
    actorId: "actr_reviewer02",
    actorType: "human",
    site: "south",
  },
  activator_south: {
    role: "activation_authority",
    actorId: "actr_activator2",
    actorType: "human",
    site: "south",
  },
  hostile_ai: {
    role: "evidence_reviewer",
    actorId: "actr_ai00000001",
    actorType: "ai",
    site: "north",
  },
  hostile_system: {
    role: "activation_authority",
    actorId: "actr_system0001",
    actorType: "system",
    site: "north",
  },
} as const;

export type DemoFixture = keyof typeof catalog;

export const demoFixtureNames = Object.keys(catalog) as DemoFixture[];

export function resolveDemoFixture(
  name: string,
  sites: { north: string | null; south: string | null },
): TrustedExecutionContext | null {
  if (!Object.hasOwn(catalog, name)) {
    return null;
  }
  const entry = catalog[name as DemoFixture];
  const permissions = permissionsForRole(entry.role);
  if (permissions === null) {
    return null;
  }
  const siteId = entry.site === null ? null : sites[entry.site];
  return createLocalTestExecutionContext({
    actorId: entry.actorId,
    actorType: entry.actorType,
    tenantId: DEMO_TENANT,
    siteId,
    permissions,
    correlationId: "cor_democenter",
  });
}
