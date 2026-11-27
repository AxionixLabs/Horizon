import { useCallback, useLayoutEffect, useState } from "react";
import type { PlatformSubmission, PlatformTesting, ReleaseCandidate } from "../../../src/release-testing/types.js";
import { contentFingerprint, draftFor, fingerprint, requirementForEditor, type Draft } from "./task-detail-model.js";

function snapshotFor(task: ReleaseCandidate | undefined, targetId: string) {
  const draft = task ? draftFor(task, targetId) : undefined;
  const content = {
    requirement: requirementForEditor(task?.requirement),
    submissions: task?.submissions ?? {},
    testing: task?.testing ?? {},
  };
  return { draft, ...content, revision: task?.updatedAt,
    baseline: draft ? fingerprint(draft) + contentFingerprint(content) : "" };
}

/** Keep the editable fields, server revision and saved baseline in one snapshot. */
export function useTaskDetailDraft(task: ReleaseCandidate | undefined, targetId: string, busy: boolean) {
  const [editor, setEditor] = useState(() => snapshotFor(task, targetId));
  const dirty = Boolean(editor.draft && fingerprint(editor.draft) + contentFingerprint(editor) !== editor.baseline);
  const loadTask = useCallback((value: ReleaseCandidate, selectedTargetId: string) => {
    setEditor(snapshotFor(value, selectedTargetId));
  }, []);

  useLayoutEffect(() => {
    if (task && !dirty && !busy) loadTask(task, targetId);
  }, [task, targetId, dirty, busy, loadTask]);

  const updateDraft = (change: Partial<Draft>) => setEditor(value => value.draft
    ? { ...value, draft: { ...value.draft, ...change } } : value);
  const updateRequirement = (summary: string) => setEditor(value => ({ ...value,
    requirement: { source: "text", summary, updatedAt: new Date().toISOString() } }));
  const updateSubmission = (change: Partial<PlatformSubmission>) => {
    if (!targetId) return;
    setEditor(value => ({ ...value, submissions: { ...value.submissions,
      [targetId]: { ...value.submissions[targetId], ...change, updatedAt: new Date().toISOString() } } }));
  };
  const updateTesting = (change: Partial<PlatformTesting>) => {
    if (!targetId) return;
    setEditor(value => ({ ...value, testing: { ...value.testing,
      [targetId]: { ...value.testing[targetId], ...change, updatedAt: new Date().toISOString() } } }));
  };
  return { ...editor, dirty, loadTask, updateDraft, updateRequirement, updateSubmission, updateTesting };
}
