/**
 * Status words already stored by the operational records.
 * Snapshot validation and the state loader both use these lists.
 */

export const studyStatuses = ["active"] as const;
export type StudyStatus = (typeof studyStatuses)[number];

export const siteStatuses = ["registered", "activated"] as const;
export type SiteStatus = (typeof siteStatuses)[number];

export const planStatuses = ["draft", "approved"] as const;
export type PlanStatus = (typeof planStatuses)[number];

const studyStatusSet: ReadonlySet<string> = new Set(studyStatuses);
const siteStatusSet: ReadonlySet<string> = new Set(siteStatuses);
const planStatusSet: ReadonlySet<string> = new Set(planStatuses);

export function isStudyStatus(value: unknown): value is StudyStatus {
  return typeof value === "string" && studyStatusSet.has(value);
}

export function isSiteStatus(value: unknown): value is SiteStatus {
  return typeof value === "string" && siteStatusSet.has(value);
}

export function isPlanStatus(value: unknown): value is PlanStatus {
  return typeof value === "string" && planStatusSet.has(value);
}
