import { ApiError } from "../../shared/api.js";

export interface ContactCandidate {
  userId: string;
  name?: string;
  department?: string;
  position?: string;
  jobNumber?: string;
}

/** Error details are external input, not an executable extension of Error. */
export function contactCandidates(error: unknown): ContactCandidate[] {
  if (!(error instanceof ApiError) || error.status !== 409 || !Array.isArray(error.details?.candidates)) return [];
  const clean = (value: unknown): string | undefined => {
    if (typeof value !== "string") return undefined;
    const text = value.trim();
    return text && text.length <= 160 && !/[\r\n\u0000]/.test(text) ? text : undefined;
  };
  const result: ContactCandidate[] = [];
  for (const value of error.details.candidates) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const userId = clean(value.userId);
    if (!userId || result.some(item => item.userId === userId)) continue;
    result.push({ userId, name: clean(value.name), department: clean(value.department), position: clean(value.position), jobNumber: clean(value.jobNumber) });
  }
  return result;
}

export function contactDescription(candidate: ContactCandidate): string {
  return [candidate.department && `部门：${candidate.department}`, candidate.position && `职位：${candidate.position}`, candidate.jobNumber && `工号：${candidate.jobNumber}`, `userId：${candidate.userId}`].filter(Boolean).join(" · ");
}
