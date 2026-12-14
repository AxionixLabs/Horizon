export type PaintStatus="loading"|"ready"|"failed";
export interface PaintLoadState {token:object;status:PaintStatus}
export function paintStatus(state:PaintLoadState,token:object,enabled:boolean):PaintStatus{
  return enabled&&state.token===token?state.status:"loading";
}
/** 不允许旧资源组的 DOM 错误或异步回执覆盖当前请求。失败终态只能由新请求重启。 */
export function settlePaintLoad(state:PaintLoadState,token:object,status:PaintStatus):PaintLoadState{
  if(state.token!==token||state.status==="failed"||state.status===status)return state;
  return {token,status};
}
