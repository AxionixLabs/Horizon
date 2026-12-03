import { useCallback, useLayoutEffect, useState } from "react";
import type { CompatibilitySystem, PlatformSubmission, PlatformTesting, ReleaseCandidate, SoftwareTarget } from "../../../src/release-testing/types.js";
import { withDefaultCompatibility } from "../../../src/release-testing/compatibility.js";
import { contentFingerprint, draftFor, fingerprint, requirementForEditor, type Draft } from "./task-detail-model.js";

function snapshotFor(task: ReleaseCandidate | undefined, targetId: string, targets: SoftwareTarget[], matrix: CompatibilitySystem[] | undefined) {
  const draft = task ? draftFor(task, targetId) : undefined;
  const content = {
    requirement: requirementForEditor(task?.requirement),
    submissions: task?.submissions ?? {},
    selfTesting: Object.fromEntries(Object.entries(task?.selfTesting ?? {}).filter(([id]) => task?.linkedTargets.includes(id))),
    testing: withDefaultCompatibility(task?.testing, targets.filter(target => task?.linkedTargets.includes(target.id)), matrix ?? []),
  };
  return { draft, ...content, revision: task?.updatedAt,
    baseline: draft ? fingerprint(draft) + contentFingerprint(content) : "" };
}

/** Keep the editable fields, server revision and saved baseline in one snapshot. */
export function useTaskDetailDraft(task: ReleaseCandidate | undefined, targetId: string, busy: boolean, targets: SoftwareTarget[], matrix: CompatibilitySystem[] | undefined) {
  const [editor, setEditor] = useState(() => snapshotFor(task, targetId, targets, matrix));
  const dirty = Boolean(editor.draft && fingerprint(editor.draft) + contentFingerprint(editor) !== editor.baseline);
  const loadTask = useCallback((value: ReleaseCandidate, selectedTargetId: string) => {
    setEditor(snapshotFor(value, selectedTargetId, targets, matrix));
  }, [targets, matrix]);
  const syncTaskRevision = useCallback((value: ReleaseCandidate) => {
    setEditor(current => ({ ...current, revision: value.updatedAt }));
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
  const updateSelfTesting = (content: string) => {
    if (!targetId) return;
    setEditor(value => ({ ...value, selfTesting: { ...value.selfTesting, [targetId]: { content } } }));
  };
  return { ...editor, dirty, loadTask, syncTaskRevision, updateDraft, updateRequirement, updateSubmission, updateTesting, updateSelfTesting };
}
