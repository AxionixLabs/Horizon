import { sampleKeplerOrbit } from "../math/orbital-physics.js";
import type { GalaxyEffectDefinition } from "./types.js";
import { variation } from "./variation.js";

const SEMIMAJOR = 1.7;
const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
export function cometActivity(distance:number,time:number,seed:number) {
  const proximity=Math.min(1,.42/Math.max(.12,distance));
  const phase=Math.sin(time*(1.9+seed%7*.07)+seed*.13);
  return {proximity,jet:proximity*smooth((phase-.25)/.75)};
}

/** The director grants one host; each visit varies trajectory and eccentricity. */
export const comet: GalaxyEffectDefinition = {
  id: "occasional-comet", layer: "foreground",
  create() {
    const orbit = { x: 0, y: 0, vx: 0, vy: 0, distance: 0, mean: 0 };
    const point = { x: 0, y: 0, depth: 0, perspective: 1 }, ahead = { ...point };
    return { render(frame) {
      const event = frame.events?.find(event => event.kind === "comet");
      if (frame.reducedMotion || !event) return;
      const tilt = event.angle, eccentricity = .66 + event.seed % 160 / 1000;
      const direction = variation(event.seed, 11) > .5 ? 1 : -1;
      sampleKeplerOrbit((event.age / event.duration - .5) * 1.24 * direction, eccentricity, orbit);
      const opacity = smooth((.62 - Math.abs(orbit.mean)) / .22);
      if (!opacity) return;
      const fragments = variation(event.seed, 12) < .3 && frame.quality !== "economy" ? 2 : 0;
      const allowance = frame.takeBudget(frame.quality === "economy" ? 12 : 24);
      const fragmentsGranted = allowance >= 16 ? fragments : 0;
      const segments = Math.floor(Math.max(0, allowance - 4 - fragmentsGranted) / 2);
      if (!segments) return;
      const a = Math.min(frame.width * .55, frame.height * .9);
      frame.projectOrbit(Math.atan2(orbit.y, orbit.x) + tilt, orbit.distance * SEMIMAJOR, point);
      const ax = orbit.x + orbit.vx * .001 * direction, ay = orbit.y + orbit.vy * .001 * direction;
      frame.projectOrbit(Math.atan2(ay, ax) + tilt, Math.hypot(ax, ay) * SEMIMAJOR, ahead);
      const x = point.x * frame.scale, y = point.y * frame.scale, vx = ahead.x - point.x, vy = ahead.y - point.y;
      const distance = Math.hypot(x, y), speed = Math.hypot(vx, vy), awayX = x / distance, awayY = y / distance;
      if (distance < .001 || speed < .000001) return;
      const length = Math.min(58 * frame.scale, a * .24) * Math.min(1, .38 / orbit.distance) * (.75 + variation(event.seed, 13) * .5);
      const c = frame.context;
      const activity=cometActivity(orbit.distance,event.age,event.seed);
      c.beginPath();c.rect(0,0,frame.width,frame.height);
      for(const body of frame.bodies)if(body.depth>point.depth){c.moveTo(body.x+body.radius,body.y);c.arc(body.x,body.y,body.radius,0,Math.PI*2);}
      if(point.depth<0){c.moveTo(frame.star.x+frame.star.radius,frame.star.y);c.arc(frame.star.x,frame.star.y,frame.star.radius,0,Math.PI*2);}
      c.clip("evenodd");
      c.translate(frame.star.x + x, frame.star.y + y); c.lineCap = "round";
      // Ion tail follows the projected anti-stellar ray. Dust curves opposite orbital motion.
      for (let tail = 0; tail < 2; tail++) {
        let px = 0, py = 0;
        c.strokeStyle = tail ? "#d9bf92" : "#a9d8f4";
        for (let i = 1; i <= segments; i++) {
          const t = i / segments, curve = tail ? t * t * length * .5 : 0;
          const nx = awayX * length * t - vx / speed * curve, ny = awayY * length * t - vy / speed * curve;
          c.globalAlpha = opacity * (tail ? .24+activity.jet*.09 : .58) * (1 - t * .86);
          c.lineWidth = (tail ? 1.8+t*5.2*activity.proximity : 1.1*(1-t*.6)) * Math.min(1.3, frame.scale);
          c.beginPath(); c.moveTo(px, py); c.lineTo(nx, ny); c.stroke(); px = nx; py = ny;
        }
      }
      for(let i=0;i<2;i++){
        const sign=i?1:-1,extent=(3+activity.jet*8)*Math.min(1.3,frame.scale);
        c.strokeStyle=i?"#d8c7a1":"#b6e1f2";c.globalAlpha=opacity*activity.jet*.48;c.lineWidth=.7;
        c.beginPath();c.moveTo(0,0);c.quadraticCurveTo(-awayX*extent*.3-awayY*sign*extent*.3,-awayY*extent*.3+awayX*sign*extent*.3,awayX*extent-awayY*sign*extent*.5,awayY*extent+awayX*sign*extent*.5);c.stroke();
      }
      c.globalAlpha = opacity * .14; c.fillStyle = "#b9dcee";
      c.beginPath(); c.arc(0, 0, 4 * Math.min(1.3, frame.scale), 0, Math.PI * 2); c.fill();
      c.globalAlpha = opacity * .9; c.fillStyle = "#eff9ff";
      c.beginPath(); c.arc(0, 0, Math.max(.8, 1.3 * frame.scale), 0, Math.PI * 2); c.fill();
      // Some visits shed a few fragments after periapsis; they fade with the parent event.
      const after = smooth((event.age / event.duration - .5) * 6);
      for (let i = 0; i < fragmentsGranted; i++) {
        const distance = (i + 1) * (3 + after * 6), spread = (variation(event.seed, i + 20) - .5) * after * 8;
        c.globalAlpha = opacity * after * .42; c.fillStyle = "#c8d7dd";
        c.beginPath(); c.arc(-vx / speed * distance - vy / speed * spread, -vy / speed * distance + vx / speed * spread, .65, 0, Math.PI * 2); c.fill();
      }
    } };
  },
};
