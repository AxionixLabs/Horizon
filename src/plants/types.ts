import type { PlantLocation } from "./location.js";

export const CARE_KINDS = ["water", "fertilize", "prune", "repot", "observe"] as const;
export type CareKind = typeof CARE_KINDS[number];
export type ScheduledCareKind = Exclude<CareKind, "observe">;
export const SCHEDULED_CARE_KINDS = ["water", "fertilize", "prune", "repot"] as const satisfies readonly ScheduledCareKind[];

export interface PlantConfig {
  name: string;
  species: string | null;
  form: "broadleaf" | "fern" | "flower" | "succulent" | "other";
  location: PlantLocation;
  environment: string;
  notes: string;
}
export interface CarePlan { intervalDays: number; anchorDate: string | null }
export interface Plant extends PlantConfig {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  plans: Partial<Record<ScheduledCareKind, CarePlan>>;
  latestCare: Partial<Record<CareKind, string>>;
}
export interface CareRecord {
  id: string;
  plantId: string;
  actorId: string;
  kind: CareKind;
  date: string;
  notes: string;
  createdAt: string;
}
export type CareRecordInput = Pick<CareRecord, "id" | "kind" | "date" | "notes">;
