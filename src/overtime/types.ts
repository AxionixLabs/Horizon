export interface Period { start: string; end: string; nextDay: boolean }

export interface OvertimeRecord {
  id: string;
  personId: string;
  person: string;
  date: string;
  content: string;
  outcome: string;
  periods: Period[];
  rest: number;
  revision: number;
  updatedAt: string;
}

export type OvertimeInput = Pick<OvertimeRecord, "date" | "content" | "outcome" | "periods" | "rest" | "revision">;
export interface YearSummary { year: number; count: number }
export interface OvertimeFilter { year: number; month?: number; search?: string; person?: string; status?: string }
export interface TimeResult {
  error?: string;
  minutes?: number | null;
  intervals?: { start: number; end: number }[];
  automaticRestMinutes?: number;
  restMinutes?: number;
}
