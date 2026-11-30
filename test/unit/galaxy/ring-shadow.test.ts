import assert from "node:assert/strict";
import test from "node:test";
import { dot, planetShadow, ringShadow, stellarDirection } from "../../../frontend/features/task-header/galaxy/math/celestial-light.js";
import { createProjection } from "../../../frontend/features/task-header/galaxy/math/geometry.js";
import { RING_LIMITS } from "../../../frontend/features/task-header/galaxy/render/planet-rings.js";
import { ringOrientation } from "../../../frontend/features/task-header/galaxy/math/ring-orientation.js";
import { fillRingShadowMasks } from "../../../frontend/features/task-header/galaxy/math/ring-shadow-mask.js";
import { dragOrientation, neutralOrientation } from "../../../frontend/features/task-header/galaxy/math/quaternion.js";
import { SYSTEM_STYLES } from "../../../frontend/features/task-header/galaxy/model/config.js";
import type { RingProfile } from "../../../frontend/features/task-header/galaxy/model/types.js";

test("cached ray grid preserves both masks across five materials, full rotation and grazing light", () => {
  const ring = new Uint8ClampedArray(64*64*4), surface = new Uint8ClampedArray(ring.length);
  let maxDifference = 0, shadedRing = 0, shadedSurface = 0;
  for (const style of Object.keys(RING_LIMITS) as RingProfile["style"][]) for (let turn=0;turn<24;turn++) {
    const orientation = dragOrientation(neutralOrientation(),turn*47,turn*29);
    const profile: RingProfile = { key:style, style, tilt:-.42, flatten:.31, color:[150,200,220], seed:5 };
    const pose = ringOrientation(profile,orientation), [inner,outer] = RING_LIMITS[style];
    const light = turn%6 === 0 ? pose.u : stellarDirection(createProjection(SYSTEM_STYLES.app,orientation),turn*.47,{x:0,y:0,z:0});
    // Buffers are deliberately reused to catch stale pixels as shadows move/disappear.
    fillRingShadowMasks(ring,surface,pose,light,inner,outer,style);
    const angle = Math.atan2(pose.u.y,pose.u.x)-pose.tilt;
    const rotation = Math.atan2(Math.sin(angle)/(pose.flatten||1e-6),Math.cos(angle));
    const ringLight = {x:dot(pose.u,light),y:dot(pose.v,light),z:dot(pose.normal,light)};
    for (let y=0;y<64;y++) for(let x=0;x<64;x++) {
      const i=(y*64+x)*4, px=(x+.5-32)/32, py=(y+.5-32)/32;
      // Original polar-coordinate ray construction is the independent reference.
      const rx=px*2.45,ry=py*2.45,a=Math.atan2(ry,rx)-rotation,r=Math.hypot(rx,ry);
      const alpha=Math.round(planetShadow({x:Math.cos(a)*r,y:Math.sin(a)*r,z:0},ringLight)*.82*255);
      maxDifference=Math.max(maxDifference,Math.abs(ring[i+3]!-alpha));
      assert.equal(ring[i],4);assert.equal(ring[i+1],9);assert.equal(ring[i+2],17);
      let shade=0;
      if(px*px+py*py<1){
        const point={x:px,y:py,z:Math.sqrt(1-px*px-py*py)};
        shade=ringShadow(point,light,pose.normal,inner,outer);
        if(style==="double")shade-=ringShadow(point,light,pose.normal,inner+(outer-inner)*.28,inner+(outer-inner)*.77);
        if(style==="dust")shade-=ringShadow(point,light,pose.normal,inner+(outer-inner)*.46,inner+(outer-inner)*.56);
      }
      assert.equal(surface[i+3],Math.round(Math.max(0,shade)*.48*255));
      assert.equal(surface[i],3);assert.equal(surface[i+1],8);assert.equal(surface[i+2],15);
      if(ring[i+3])shadedRing++;if(surface[i+3])shadedSurface++;
    }
  }
  assert.ok(maxDifference<=1,`Alpha drift: ${maxDifference}/255`);
  assert.ok(shadedRing>1000 && shadedSurface>1000);
});
