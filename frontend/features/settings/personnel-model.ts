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
  return parseContactCandidates(error.details.candidates);
}

export function parseContactCandidates(value: unknown): ContactCandidate[] {
  if (!Array.isArray(value)) return [];
  const clean = (value: unknown): string | undefined => {
    if (typeof value !== "string") return undefined;
    const text = value.trim();
    return text && text.length <= 160 && !/[\r\n\u0000]/.test(text) ? text : undefined;
  };
  const result: ContactCandidate[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const candidate = item as Record<string, unknown>;
    const userId = clean(candidate.userId);
    if (!userId || result.some(item => item.userId === userId)) continue;
    result.push({ userId, name: clean(candidate.name), department: clean(candidate.department), position: clean(candidate.position), jobNumber: clean(candidate.jobNumber) });
  }
  return result;
}

export function contactDescription(candidate: ContactCandidate): string {
  return [candidate.department && `部门：${candidate.department}`, candidate.position && `职位：${candidate.position}`, candidate.jobNumber && `工号：${candidate.jobNumber}`, `userId：${candidate.userId}`].filter(Boolean).join(" · ");
}
