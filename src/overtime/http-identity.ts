import type { ApiRequest } from "../core/http-routes.js";

import { OVERTIME_ACTOR_HEADER } from "../branding.js";

export { OVERTIME_ACTOR_HEADER };
export const OVERTIME_ACCOUNT_CHANGED = "登录账号已变化或页面已过期，请先复制当前填写内容，再刷新页面后操作";

/** An expected identity is a precondition, never an alternate owner or authorization. */
export function matchesOvertimeActor(request: Pick<ApiRequest, "headers" | "principal">): boolean {
  const expected = request.headers[OVERTIME_ACTOR_HEADER];
  return request.principal?.kind === "user" && typeof expected === "string" && expected === request.principal.id;
}
