/** 场景参数只描述视觉环境，不代表植物实际生理状态。 */
import { SHENZHEN_REFERENCE,type ForestWeather } from "../../../../src/plants/climate-contract.js";
export { SHENZHEN_REFERENCE } from "../../../../src/plants/climate-contract.js";
export type { ForestWeather } from "../../../../src/plants/climate-contract.js";
export type ForestSeason = "spring" | "summer" | "autumn" | "winter";
type RGB = readonly [number, number, number];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const blend = (a: RGB, b: RGB, t: number): RGB => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const rgb = (c: RGB) => "rgb(" + c.map(Math.round).join(", ") + ")";
const seasons: Record<ForestSeason, RGB> = { spring: [164, 189, 162], summer: [40, 87, 69], autumn: [120, 129, 90], winter: [80, 111, 101] };
const climate: Record<ForestWeather, { cloud: number; rain: number; fog: number }> = {
  clear: { cloud: .08, rain: 0, fog: .08 }, cloudy: { cloud: .55, rain: 0, fog: .16 },
  overcast: { cloud: .92, rain: 0, fog: .22 }, rain: { cloud: .95, rain: .7, fog: .33 },
  fog: { cloud: .65, rain: 0, fog: .85 }, unknown: { cloud: .5, rain: 0, fog: .15 },
};
const RAD = Math.PI / 180;
// 固定深圳城市参考点，而非用户位置。太阳位置为低成本艺术照明近似，不用于天文服务。
export function shenzhenSun(instant: Date) {
  const ms = instant.getTime();
  if (!Number.isFinite(ms)) throw new RangeError("无效环境时间");
  const local = new Date(ms + 8 * 3600_000);
  const year = local.getUTCFullYear();
  if (year < 100 || year > 9998) throw new RangeError("环境日期超出范围");
  const start = Date.UTC(year, 0, 1), days = (Date.UTC(year + 1, 0, 1) - start) / 86_400_000;
  const day = (ms + 8 * 3600_000 - start) / 86_400_000;
  const hour = local.getUTCHours() + local.getUTCMinutes() / 60 + local.getUTCSeconds() / 3600 + local.getUTCMilliseconds() / 3600_000;
  const g = 2 * Math.PI * (day - .5) / days;
  const decl = .006918 - .399912 * Math.cos(g) + .070257 * Math.sin(g) - .006758 * Math.cos(2 * g) + .000907 * Math.sin(2 * g) - .002697 * Math.cos(3 * g) + .00148 * Math.sin(3 * g);
  const eot = 229.18 * (.000075 + .001868 * Math.cos(g) - .032077 * Math.sin(g) - .014615 * Math.cos(2 * g) - .040849 * Math.sin(2 * g));
  const angle = (hour * 15 + SHENZHEN_REFERENCE.longitude - 120 + eot / 4 - 180) * RAD;
  const lat = SHENZHEN_REFERENCE.latitude * RAD;
  const elevation = Math.asin(Math.max(-1, Math.min(1, Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(angle)))) / RAD;
  const azimuth = (Math.atan2(Math.sin(angle), Math.cos(angle) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) / RAD + 180) % 360;
  return { elevation, azimuth, day, days };
}
/** 固定艺术季节锚点之间连续插值；不是气象意义的实时入季判定。 */
function seasonalColor(day: number, days: number): RGB {
  const phase = day / days;
  const points: readonly [number, RGB][] = [[-.04, seasons.winter], [.08, seasons.winter], [.23, seasons.spring], [.48, seasons.summer], [.72, seasons.summer], [.86, seasons.autumn], [.96, seasons.winter], [1.08, seasons.winter]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    if (phase <= b[0]) return blend(a[1], b[1], smooth(a[0], b[0], phase));
  }
  return seasons.winter;
}
export interface ForestEnvironmentInput { instant: Date; weather?: ForestWeather; previewSeason?: ForestSeason; cloudCover?: number | null; }
export function forestEnvironment({ instant, weather = "unknown", previewSeason, cloudCover }: ForestEnvironmentInput) {
  const sun = shenzhenSun(instant);
  const baseline = climate[weather];
  const cloud=typeof cloudCover==="number"&&Number.isFinite(cloudCover)?clamp(cloudCover):baseline.cloud;
  const w={...baseline,cloud:weather==="rain"||weather==="fog"?Math.max(cloud,baseline.cloud*.8):cloud};
  const season = previewSeason ? seasons[previewSeason] : seasonalColor(sun.day, sun.days);
  const paintHue = -12 * clamp((season[0] - 40) / 125);
  const daylight = smooth(-8, 16, sun.elevation);
  const twilight = smooth(-12, -1, sun.elevation) * (1 - smooth(3, 25, sun.elevation));
  const direct = daylight * (1 - w.cloud);
  const sky = blend(blend([10, 30, 48], [166, 207, 199], daylight), [225, 184, 190], twilight * (1 - w.cloud) * .55);
  const forest = blend(blend([13, 44, 61], season, daylight * .73), [108, 161, 174], w.fog * .24);
  const far = blend(forest, sky, .24 + w.fog * .36);
  const middle = blend(forest, [12, 38, 53], .30 + (1 - daylight) * .29);
  const near = blend(middle, [6, 20, 35], .49);
  const distant = blend(far, sky, .22 + w.fog * .36);
  const air = blend(far, [103, 155, 167], .23 + w.fog * .30);
  const opening = blend(blend([66, 150, 164], [209, 230, 202], daylight), [242, 199, 194], twilight * (1 - w.cloud) * .85);
  // 冷青空气与局部暖霞分离；阴雨仍保留少量散射暖色，深夜不伪造日光。
  const warmGlow = twilight * (.22 + .78 * (1 - w.cloud));
  const leafShadow = blend(near, [12, 49, 67], .25);
  const leafLight = blend(blend([24, 77, 91], season, daylight * .74), opening, .15 + direct * .22);
  const leafTip = blend(leafLight, opening, .22 + direct * .22);
  const plantLight=blend(leafLight,[112,168,164],.24*(1-daylight)+.07);
  const plantRim=blend(leafTip,[170,199,179],.22*(1-daylight)+.08);
  const moss=blend(blend([27,85,85],[133,145,83],daylight*.65),opening,.14);
  const copper=blend(blend([92,94,76],[181,155,92],daylight*.72),opening,.12);
  const violet=blend(blend([60,72,112],[125,103,133],daylight*.55),opening,.14);
  const petal = blend([105, 111, 137], [231, 184, 190], daylight * .78 + .08);
  const petalLight = blend(petal, opening, .17 + direct * .22);
  const barkLight = blend(middle, opening, .09 + direct * .12);
  const soilLight = blend(middle, opening, .10 + daylight * .12);
  // 仅为画面湿润目标值，不能用来推断真实土壤含水量。
  const wetness = w.rain > 0 ? Math.min(1, .3 + w.rain) : w.fog * .12;
  return { ...sun, paintHue, daylight, direct, fog: w.fog, rain: w.rain, warmGlow, wetness, firefly: (1 - daylight) * (1 - w.rain * .72),
    sky: rgb(sky), distant: rgb(distant), air: rgb(air), far: rgb(far), middle: rgb(middle), near: rgb(near), opening: rgb(opening), leafShadow: rgb(leafShadow), leafLight: rgb(leafLight), leafTip: rgb(leafTip), plantLight: rgb(plantLight), plantRim: rgb(plantRim), moss: rgb(moss), copper: rgb(copper), violet: rgb(violet), petal: rgb(petal), petalLight: rgb(petalLight), barkLight: rgb(barkLight), soilLight: rgb(soilLight), light: rgb(blend([148, 180, 178], [255, 230, 160], direct)),
    lightX: clamp(.5 + Math.sin(sun.azimuth * RAD) * .43), weather };
}
export type ForestEnvironment = ReturnType<typeof forestEnvironment>;
