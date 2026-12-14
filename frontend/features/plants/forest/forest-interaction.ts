export type ForestAttentionKind="pointer"|"focus"|"press";
export type ForestAttention=Partial<Record<ForestAttentionKind,string>>;
export interface ForestAttentionState {scope:string;targets:ForestAttention}
export function updateForestAttention(current:ForestAttentionState,scope:string,kind:ForestAttentionKind,id:string,active:boolean):ForestAttentionState{
  const targets=current.scope===scope?current.targets:{};
  if(!active&&targets[kind]!==id)return current;
  if(active&&current.scope===scope&&targets[kind]===id)return current;
  const next={...targets};
  if(active)next[kind]=id;else delete next[kind];
  return {scope,targets:next};
}
export function forestAttention(current:ForestAttentionState,scope:string,ids:readonly string[],disabled:boolean):ForestAttention{
  if(disabled||current.scope!==scope)return {};
  const result:ForestAttention={};
  for(const kind of ["pointer","focus","press"] as const){
    const id=current.targets[kind];if(id&&ids.includes(id))result[kind]=id;
  }
  return result;
}
export function plantFeedback(id:string,selected:string|null,attention:ForestAttention){
  return attention.press===id?"pressed":attention.pointer===id||attention.focus===id?"attentive":selected===id?"selected":"rest";
}
