import type { QaBaseline, QaComparison, QaProfile, QaSnapshot, QaSnapshotIndex } from "./snapshot.js";

/** Archived snapshots used by historical API consumers, independently of the recent UI. */
export interface QaHistory {
  profile: QaProfile;
  scope: string;
  history: QaSnapshotIndex[];
  snapshot?: QaSnapshot;
  baseline?: QaBaseline;
  comparison?: QaComparison;
  comparisonDate?: string;
  baseUrl: string;
}
