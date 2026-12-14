import assert from "node:assert/strict";
import { it } from "node:test";
import { atmosphericPerspective,perspectiveGradientTransform } from "../../frontend/features/plants/forest/atmospheric-perspective.js";
it("fog widens in the distance without obscuring the foreground",()=>{
  const clear=atmosphericPerspective({daylight:1,direct:1,fog:0}),fog=atmosphericPerspective({daylight:1,direct:.1,fog:1});
  assert.ok(fog.r>clear.r&&fog.veil>clear.veil);
  assert.ok(fog.cy+fog.r*fog.scaleY<.78);
  assert.ok(fog.nearAir< fog.farAir*.5);
  assert.equal(perspectiveGradientTransform(clear),"translate(0.55 0.41) scale(1 0.57) translate(-0.55 -0.41)");
  for(let i=0;i<=100;i++){const m=atmosphericPerspective({daylight:1,direct:1-i/100,fog:i/100});
    assert.ok(m.nearAir*m.nearCore<m.farAir*m.farCore);
    assert.ok(m.veil<=.256&&m.cy+m.r*m.scaleY<.78);
  }
});
