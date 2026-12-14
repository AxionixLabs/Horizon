import assert from "node:assert/strict";
import test from "node:test";
import { forestAttention,updateForestAttention,plantFeedback,type ForestAttentionState } from "../../frontend/features/plants/forest/forest-interaction.js";
import { paintStatus,settlePaintLoad,type PaintLoadState } from "../../frontend/features/plants/forest/paint-load-state.js";

test("光学反馈即时切换，旧离开不清除新目标，跨场景和权限禁用清除反馈",()=>{
  let s:ForestAttentionState={scope:"a:canopy",targets:{}};
  s=updateForestAttention(s,"a:canopy","pointer","a",true);
  s=updateForestAttention(s,"a:canopy","pointer","b",true);
  s=updateForestAttention(s,"a:canopy","pointer","a",false);
  assert.equal(plantFeedback("b","a",forestAttention(s,"a:canopy",["a","b"],false)),"attentive");
  assert.equal(plantFeedback("a","a",forestAttention(s,"a:canopy",["a","b"],false)),"selected");
  s=updateForestAttention(s,"a:canopy","press","b",true);
  assert.equal(plantFeedback("b","a",forestAttention(s,"a:canopy",["a","b"],false)),"pressed");
  assert.deepEqual(forestAttention(s,"b:canopy",["b"],false),{});
  assert.deepEqual(forestAttention(s,"a:canopy",["a"],false),{});
  assert.deepEqual(forestAttention(s,"a:canopy",["a","b"],true),{});
  s=updateForestAttention(s,"a:canopy","press","b",false);
  assert.equal(plantFeedback("b",null,forestAttention(s,"a:canopy",["b"],false)),"attentive");
});
test("旧素材加载回执无法覆盖新请求，失败后只允许新请求重新加载",()=>{
  const a={},b={};
  let state:PaintLoadState={token:a,status:"ready"};
  assert.equal(paintStatus(state,b,true),"loading");
  assert.equal(paintStatus(state,a,false),"loading");
  state={token:b,status:"loading"};
  assert.strictEqual(settlePaintLoad(state,a,"failed"),state);
  state=settlePaintLoad(state,b,"ready");
  assert.equal(paintStatus(state,b,true),"ready");
  state=settlePaintLoad(state,b,"failed");
  assert.equal(paintStatus(state,b,true),"failed");
  assert.strictEqual(settlePaintLoad(state,b,"ready"),state);
});
