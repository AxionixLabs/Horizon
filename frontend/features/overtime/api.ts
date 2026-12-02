import { requestJson } from "../../shared/api.js";
import type { OvertimeInput, OvertimeRecord, YearSummary } from "../../../src/overtime/types.js";
import type { OvertimeDraftView } from "../../../src/overtime/draft-types.js";

const base = "/api/v1/overtime";
const readRecords = (year: number, signal: AbortSignal) => requestJson<{ records: OvertimeRecord[]; scope: "self" | "all" }>(`${base}/records?year=${year}`, { signal });
export const overtimeApi = {
  aiStatus: (signal: AbortSignal) => requestJson<{ enabled: boolean }>(`${base}/ai/status`, { signal }),
  createDraft: (date: string, requestId: string, signal: AbortSignal) => requestJson<OvertimeDraftView>(`${base}/ai/drafts`, { method: "POST", body: JSON.stringify({ date, requestId }), signal }),
  readDraft: (id: string, signal?: AbortSignal) => requestJson<OvertimeDraftView>(`${base}/ai/drafts/${id}`, { signal }),
  cancelDraft: (id: string, revision: number) => requestJson<OvertimeDraftView>(`${base}/ai/drafts/${id}/cancel`, { method: "POST", body: JSON.stringify({ revision }) }),
  records: readRecords,
  async load(year: number, signal: AbortSignal) {
    const [result, metadata] = await Promise.all([
      readRecords(year, signal),
      requestJson<{ years: YearSummary[] }>(`${base}/years`, { signal }),
    ]);
    return { ...result, ...metadata, year };
  },
  save(record: OvertimeRecord) {
    const input: OvertimeInput = { date: record.date, content: record.content, outcome: record.outcome, periods: record.periods, rest: record.rest, revision: record.revision };
    return requestJson<OvertimeRecord>(`${base}/records/${record.id}`, { method: "PUT", body: JSON.stringify(input) });
  },
  remove(record: OvertimeRecord) { return requestJson<void>(`${base}/records/${record.id}?revision=${record.revision}`, { method: "DELETE" }); },
};
