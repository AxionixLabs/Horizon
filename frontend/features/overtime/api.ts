import { requestJson } from "../../shared/api.js";
import type { OvertimeInput, OvertimeRecord, YearSummary } from "../../../src/overtime/types.js";

const base = "/api/v1/overtime";
const readRecords = (year: number, signal: AbortSignal) => requestJson<{ records: OvertimeRecord[]; scope: "self" | "all" }>(`${base}/records?year=${year}`, { signal });
export const overtimeApi = {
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
