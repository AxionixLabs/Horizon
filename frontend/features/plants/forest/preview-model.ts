import { forestEnvironment, type ForestSeason, type ForestWeather } from "./environment.js";

export const PREVIEW_PRESETS = [
  { id: "sunlit", label: "晴昼", hour: "12:30", weather: "clear" },
  { id: "rain-dusk", label: "雨暮", hour: "18:20", weather: "rain" },
  { id: "firefly", label: "晴夜", hour: "22:00", weather: "clear" },
] as const;
export type ForestPreviewPreset = typeof PREVIEW_PRESETS[number]["id"];
const dates: Record<ForestSeason, string> = {
  spring: "2026-04-15", summer: "2026-07-15", autumn: "2026-11-01", winter: "2026-01-15",
};
/** 预览固定日期与时区，不读取或冒充实时气象。 */
export function previewEnvironment(season: ForestSeason, hour: string, weather: ForestWeather) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hour)) throw new RangeError("无效预览时间");
  return forestEnvironment({ instant: new Date(dates[season] + "T" + hour + ":00+08:00"), weather, previewSeason: season });
}
