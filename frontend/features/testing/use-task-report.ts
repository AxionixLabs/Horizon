import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../app/auth.js";
import { requestJson } from "../../shared/api.js";
import type { ReleaseCandidate } from "../../../src/release-testing/types.js";
import type { TestReport } from "../../../src/test-reports/types.js";

/** Task entries only generate and link to reports; review and signing live in the HTML document. */
export function useTaskReport(task: ReleaseCandidate | undefined, active: boolean, targetId: string) {
  const { permissions } = useAuth();
  const canRead = permissions.includes("report:read"), canGenerate = permissions.includes("report:generate");
  const [report, setReport] = useState<TestReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [operation, setOperation] = useState<"generate">();
  const [error, setError] = useState(""), [readError, setReadError] = useState("");
  const [generationFailed, setGenerationFailed] = useState(false);
  const pending = useRef(false), revision = useRef(0);
  const taskId = task?.id;
  const scope = `task:${taskId ?? ""}:platform:${targetId}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const hasLoaded = useRef(false);
  const failed = useRef(false);
  const endpoint = taskId && targetId ? `/api/v1/test-reports?candidateId=${encodeURIComponent(taskId)}&targetId=${encodeURIComponent(targetId)}` : undefined;
  const reload = useCallback(async () => {
    if (!endpoint || !canRead || pending.current) return;
    const request = ++revision.current;
    if (!hasLoaded.current) setLoading(true);
    try {
      const value = await requestJson<TestReport | null>(endpoint);
      if (request !== revision.current || currentScope.current !== scope) return;
      hasLoaded.current = true;
      setReport(previous => JSON.stringify(previous) === JSON.stringify(value) ? previous : value);
      setReadError("");
      if (value && failed.current && !value.signingBlockedReason) {
        setError(""); failed.current = false;
      }
      if (value && !value.signingBlockedReason) setGenerationFailed(false);
      return value;
    } catch (cause) {
      if (request === revision.current && currentScope.current === scope) setReadError(cause instanceof Error ? cause.message : "读取报告失败，请重试");
    } finally { if (request === revision.current) setLoading(false); }
  }, [endpoint, canRead, scope]);

  useEffect(() => {
    setReport(null); hasLoaded.current = false; setError(""); setReadError(""); setGenerationFailed(false); setLoading(Boolean(endpoint));
    failed.current = false;
    return () => { revision.current++; };
  }, [scope]);
  useEffect(() => { if (active) void reload(); }, [reload, task?.updatedAt, active]);
  useEffect(() => {
    if (!active) return;
    const refresh = () => { if (document.visibilityState === "visible") void reload(); };
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [active, reload]);

  const generate = async (id: string) => {
    if (pending.current) return;
    pending.current = true; failed.current = false;
    revision.current++; setLoading(false); setOperation("generate"); setError("");
    try {
      const next = await requestJson<TestReport>("/api/v1/test-reports", {
        method: "POST", body: JSON.stringify({ candidateId: id, targetIds: [targetId] }),
      }, 60000);
      if (currentScope.current !== scope) return;
      setReport(next); setReadError(""); setGenerationFailed(false);
      return next;
    } catch (cause) {
      // Reconcile a lost response by reading this operation, never replay it.
      try {
        const saved = await requestJson<TestReport | null>(`/api/v1/test-reports?candidateId=${encodeURIComponent(id)}&targetId=${encodeURIComponent(targetId)}`);
        if (currentScope.current !== scope) return;
        setReport(saved);
        if (saved && !saved.signingBlockedReason && saved.targetIds?.length === 1 && saved.targetIds[0] === targetId) {
          setReadError(""); setGenerationFailed(false); return saved;
        }
      } catch {
        if (currentScope.current === scope) setReadError("暂时无法核对操作结果，请重新读取");
      }
      if (currentScope.current === scope) {
        failed.current = true;
        setError(cause instanceof Error ? cause.message : "报告生成失败，请重试");
        setGenerationFailed(true);
      }
    } finally { pending.current = false; setOperation(undefined); }
  };

  const progress = task?.targetProgress?.[targetId];
  const eligible = progress?.currentProgress === "release-flow" && progress.releaseState === "pending-signature";
  const signed = report?.approvalState === "signed";
  const approvalLabel = report?.signingBlockedReason ? eligible ? "需要更新报告" : "历史报告" : signed ? "已签发" : "待签发";
  const entryLabel = operation === "generate" ? "正在生成…" : readError ? "报告读取失败"
    : report ? "查看测试报告" : eligible && canGenerate ? generationFailed ? "重试生成" : "生成本平台报告" : "测试报告";
  return { report, loading, operation, error: readError || error, loadFailed: Boolean(readError), canRead, canGenerate, eligible, approvalLabel, entryLabel, entryActionable: eligible && canGenerate && !report,
    reload, generate: async () => canGenerate && taskId && targetId ? generate(taskId) : undefined,
  };
}
