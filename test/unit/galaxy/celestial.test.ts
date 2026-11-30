import assert from "node:assert/strict";
import test from "node:test";
import { detailResolution,dot,planetShadow,ringShadow,stellarDirection } from "../../../frontend/features/task-header/galaxy/math/celestial-light.js";
import { createProjection } from "../../../frontend/features/task-header/galaxy/math/geometry.js";
import { SYSTEM_STYLES } from "../../../frontend/features/task-header/galaxy/model/config.js";
import { dragOrientation,neutralOrientation } from "../../../frontend/features/task-header/galaxy/math/quaternion.js";
import { diskOverlap,satelliteGeometry } from "../../../frontend/features/task-header/galaxy/math/satellites.js";
import { ambientCandidates } from "../../../frontend/features/task-header/galaxy/effects/ambient-policy.js";
import { EventDirector } from "../../../frontend/features/task-header/galaxy/effects/event-director.js";
import { cometActivity } from "../../../frontend/features/task-header/galaxy/effects/comet.js";
import { nightCloud } from "../../../frontend/features/task-header/galaxy/effects/planet-weather.js";
import { GalaxyModel } from "../../../frontend/features/task-header/galaxy/model/model.js";
import { model,moduleEntries } from "../../helpers/galaxy-fixture.js";

test("lighting remains normalized through full camera rotations and reverses across an orbit",()=>{
  for(let i=0;i<30;i++){
    const project=createProjection(SYSTEM_STYLES.app,dragOrientation(neutralOrientation(),i*40,i*27));
    const light=stellarDirection(project,i*.3,{x:0,y:0,z:0}),opposite=stellarDirection(project,i*.3+Math.PI,{x:0,y:0,z:0});
    assert.ok(Math.abs(dot(light,light)-1)<1e-9);assert.ok(Math.abs(dot(light,opposite)+1)<1e-9);
  }
});
test("planet and ring ray shadows reject illuminated, grazing and out-of-band rays",()=>{
  const light={x:1,y:0,z:0};
  assert.equal(planetShadow({x:-2,y:0,z:0},light),1);
  assert.equal(planetShadow({x:2,y:0,z:0},light),0);
  assert.equal(planetShadow({x:-2,y:2,z:0},light),0);
  const point={x:.6,y:0,z:.8},normal={x:0,y:0,z:1};
  assert.ok(ringShadow(point,{x:.9,y:0,z:-Math.sqrt(.19)},normal,1.2,2.3)>.8);
  assert.equal(ringShadow(point,light,normal,1.2,2.3),0);
  assert.equal(ringShadow(point,{x:0,y:0,z:1},normal,1.2,2.3),0);
});
test("satellite eclipses and visible shadows follow geometry, stay bounded and change with camera",()=>{
  const project=createProjection(SYSTEM_STYLES.productivity);let shadowCount=0,eclipses=0,front=0,back=0;
  for(let time=0;time<800;time+=.2){
    const light=stellarDirection(project,time*.05,{x:0,y:0,z:0}),s=satelliteGeometry(project,light,time,false);
    assert.ok(Math.abs(Math.hypot(s.moon.x,s.moon.y,s.moon.z)-1.85)<1e-8);
    if(s.moon.z>0)front++;else back++;
    if(s.darkness>.8)eclipses++;
    if(s.shadow){shadowCount++;assert.ok(s.shadow.z>0);assert.ok(dot(s.shadow,light)>0);assert.ok(Math.abs(dot(s.shadow,s.shadow)-1)<1e-8);}
  }
  assert.ok(shadowCount>10&&eclipses>10&&front>0&&back>0);
  const rotated=createProjection(SYSTEM_STYLES.productivity,dragOrientation(neutralOrientation(),200,90));
  assert.notDeepEqual(satelliteGeometry(project,{x:1,y:0,z:0},4,false).moon,satelliteGeometry(rotated,{x:1,y:0,z:0},4,false).moon);
});
test("transits use disk overlap, not arbitrary timed darkening",()=>{
  assert.equal(diskOverlap(10,2,20),0);assert.equal(diskOverlap(10,2,0),Math.PI*4);
  assert.ok(diskOverlap(10,2,10)>0&&diskOverlap(10,2,10)<Math.PI*4);
  assert.equal(diskOverlap(0,3,1),0);
});
test("all ambient types have eligible hosts, respect budgets, avoid repeats and cancel removed targets",()=>{
  const systems=new GalaxyModel().update({model,entries:moduleEntries,scope:{kind:"all"}});
  const source=(time:number)=>systems.map(system=>({id:system.id,time,available:true,orbits:system.rings,bodies:system.planets.map(p=>({id:p.id,material:p.material,hasRing:Boolean(p.ring),readyCount:0}))}));
  const director=new EventDirector(9713),seen=new Set<string>(),previous=new Map<string,string>(),seenSeeds=new Set<number>();
  for(let i=0;i<60000 && (i<12000 || seen.size<9);i++){
    const sources=source(i/10);director.update(sources,.1,i>10000,false);
    const events=director.events;assert.ok(events.filter(e=>e.kind!=="storm"&&e.kind!=="comet").length<=(i>10000?1:2));
    assert.equal(new Set(events.map(e=>e.systemId)).size,events.length);
    for(const event of events){
      if(event.kind==="comet")continue;
      assert.ok(ambientCandidates(sources.find(s=>s.id===event.systemId)!).some(c=>c.kind===event.kind&&c.bodyId===event.bodyId));
      seen.add(event.kind);
      if(!seenSeeds.has(event.seed)){assert.notEqual(previous.get(event.systemId),event.kind);previous.set(event.systemId,event.kind);seenSeeds.add(event.seed);}
    }
  }
  assert.deepEqual([...seen].sort(),["clouds","collision","dust","flare","glint","lightning","meteor","probe","spokes"]);
  assert.ok(!ambientCandidates({id:"app",time:0,available:true,bodies:[]}).some(c=>["meteor","lightning","spokes","collision"].includes(c.kind)));
  director.update(source(1200).map(s=>({...s,bodies:[],orbits:[]})),0,false,false);
  assert.ok(director.events.every(e=>!e.bodyId&&e.kind!=="collision"));
});
test("comet jets intensify near the star and remain deterministic and bounded",()=>{
  let min=1,max=0;
  for(let time=0;time<20;time+=.1){const near=cometActivity(.22,time,72),far=cometActivity(2,time,72);assert.ok(near.jet>=far.jet&&near.jet<=1&&far.jet>=0);min=Math.min(min,near.jet);max=Math.max(max,near.jet);}
  assert.ok(min<.01&&max>.9);assert.deepEqual(cometActivity(.4,4,1),cometActivity(.4,4,1));
});
test("cloud lightning only lights a visible night-side region; cache sizes are bounded",()=>{
  assert.equal(nightCloud({lightX:0,lightY:0,lightZ:1} as never,10).visible,false);
  assert.equal(nightCloud({lightX:1,lightY:0,lightZ:0} as never,10).visible,true);
  assert.equal(detailResolution(20,3),128);assert.equal(detailResolution(100,2),256);assert.equal(detailResolution(1000,4),256);
});
