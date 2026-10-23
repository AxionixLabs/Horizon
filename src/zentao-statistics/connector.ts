import type { StatisticsPayload } from "./payload.js";

export interface ConnectorReceipt { status: "accepted"; httpStatus: number }

/** A connector receipt acknowledges the trigger, not the downstream table write. */
export async function submitStatistics(url: string, payload: StatisticsPayload,
  request: typeof fetch = fetch): Promise<ConnectorReceipt> {
  try {
    const response = await request(url, { method: "POST", headers: { "content-type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload), redirect: "error", credentials: "omit", signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error();
    const body = await response.text();
    if (body.trim()) {
      const result: unknown = JSON.parse(body);
      if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error();
      const value = result as Record<string, unknown>;
      if (value.success === false || ["error", "fail", "failed", "failure"].includes(String(value.status).toLowerCase())
        || (value.errcode !== undefined && String(value.errcode) !== "0")
        || (value.code !== undefined && !["0", "200", "success", "ok"].includes(String(value.code).toLowerCase()))) throw new Error();
    }
    return { status: "accepted", httpStatus: response.status };
  } catch { throw new Error("ZenTao statistics connector acceptance was not confirmed"); }
}
