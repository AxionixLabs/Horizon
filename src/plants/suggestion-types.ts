import type { ScheduledCareKind } from "./types.js";

/** 仅建议复查间隔，不是实际养护记录、健康诊断或执行指令。 */
export interface PlantSuggestion {
  plantId: string;
  revision: number;
  kind: ScheduledCareKind;
  intervalDays: number | null;
  reason: string;
  observation: string;
}
