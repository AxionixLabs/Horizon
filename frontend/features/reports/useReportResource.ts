import { useEffect, useState } from "react";
import { requestJson } from "../../shared/api.js";

/** A new selection never displays a previous selection's data; late reads cannot replace it. */
export function useReportResource<T>(path: string | undefined, reload = 0) {
  const [state, setState] = useState<{ path?: string; reload: number; value?: T; error?: string }>({ reload: -1 });
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void requestJson<T>(path, { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setState({ path, reload, value }); })
      .catch(error => { if (!controller.signal.aborted) setState({ path, reload, error: error instanceof Error ? error.message : "报告读取失败" }); });
    return () => controller.abort();
  }, [path, reload]);
  const current = state.path === path && state.reload === reload ? state : undefined;
  return { value: current?.value, error: current?.error, loading: Boolean(path) && !current };
}
