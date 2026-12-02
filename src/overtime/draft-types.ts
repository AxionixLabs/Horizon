export interface OvertimeDraftText { content: string; outcome: string; }
export interface OvertimeDraftView {
  id: string;
  personId: string;
  revision: number;
  date: string;
  status: "queued" | "generating" | "succeeded" | "failed" | "cancelled";
  draft?: OvertimeDraftText;
  sources: { id: string; project: string; task: string; platform: string; at: string }[];
  message?: string;
}
