import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../app/auth.js";
import { requestJson } from "../../shared/api.js";
import type { ReleaseCandidate } from "../../../src/release-testing/types.js";
import type { TestReport } from "../../../src/test-reports/types.js";

export function useTaskReport(task: ReleaseCandidate | undefined, open: boolean) {
  const { permissions, user } = useAuth();
  const canRead = permissions.includes("report:read");
  const canGenerate = permissions.includes("report:generate");
  const [report, setReport] = useState<TestReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [operation, setOperation] = useState<"generate" | "sign" | undefined>();
  const [error, setError] = useState("");
  const [readError, setReadError] = useState("");
  const loadFailed = Boolean(readError);
  const [generationFailed, setGenerationFailed] = useState(false);
  const pending = useRef(false);
  const failedOperation = useRef<{ kind: "generate" | "sign"; id: string } | undefined>(undefined);
  const revision = useRef(0);
  const currentTaskId = useRef(task?.id);
  currentTaskId.current = task?.id;
  const taskId = task?.id;

  const reload = useCallback(async () => {
    if (!taskId || !canRead || pending.current) return;
    const request = ++revision.current;
    setLoading(true);
    try {
      const value = await requestJson<TestReport | null>(`/api/v1/test-reports?candidateId=${encodeURIComponent(taskId)}`);
      if (request !== revision.current || currentTaskId.current !== taskId) return;
      setReport(previous => JSON.stringify(previous) === JSON.stringify(value) ? previous : value);
      setReadError("");
      const failed = failedOperation.current;
      if (value && failed && (failed.kind === "generate" ? !value.signingBlockedReason : value.id !== failed.id || value.approvalState === "signed" || value.signatures?.some(signature => signature.userId === user?.id))) {
        setError(""); failedOperation.current = undefined;
      }
      if (value) setGenerationFailed(false);
      return value;
    } catch (cause) {
      if (request === revision.current && currentTaskId.current === taskId) {
        setReadError(cause instanceof Error ? cause.message : "读取报告失败，请重试");
      }
    } finally { if (request === revision.current) setLoading(false); }
  }, [taskId, canRead, user?.id]);

  useEffect(() => {
    setReport(null); setError(""); setReadError(""); setGenerationFailed(false);
    failedOperation.current = undefined;
    return () => { revision.current++; };
  }, [taskId]);
  useEffect(() => {
    if (open || task?.currentProgress === "release-flow") void reload();
  }, [reload, task?.updatedAt, task?.currentProgress, open]);
  useEffect(() => {
    if (!open) return;
    const refresh = () => { if (document.visibilityState === "visible") void reload(); };
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [open, reload]);

  const mutate = async (kind: "generate" | "sign", id: string) => {
    if (pending.current || !taskId) return;
    pending.current = true;
    failedOperation.current = undefined;
    revision.current++;
    setLoading(false); setOperation(kind); setError("");
    try {
      const next = await requestJson<TestReport>(kind === "generate" ? "/api/v1/test-reports" : `/api/v1/test-reports/${encodeURIComponent(id)}/sign`, {
        method: "POST", ...(kind === "generate" ? { body: JSON.stringify({ candidateId: taskId }) } : {}),
      }, 60000);
      if (currentTaskId.current !== taskId) return;
      setReport(next); setReadError(""); setGenerationFailed(false);
      return next;
    } catch (cause) {
      // A lost response can follow a committed write. Reconcile by reading;
      // never replay the mutation automatically.
      try {
        const saved = await requestJson<TestReport | null>(`/api/v1/test-reports?candidateId=${encodeURIComponent(taskId)}`);
        if (currentTaskId.current !== taskId) return;
        setReport(saved);
        const confirmed = saved && (kind === "generate" ? !saved.signingBlockedReason : saved.id === id && saved.signatures?.some(signature => signature.userId === user?.id));
        if (confirmed) { setReadError(""); setGenerationFailed(false); return saved; }
      } catch { /* Keep the original operation error until a later successful read. */ }
      if (currentTaskId.current === taskId) {
        failedOperation.current = { kind, id };
        setError(cause instanceof Error ? cause.message : kind === "generate" ? "报告生成失败，请重试" : "签发失败，请重试");
        if (kind === "generate") setGenerationFailed(true);
      }
    } finally {
      pending.current = false;
      if (currentTaskId.current === taskId) setOperation(undefined);
    }
  };

  const eligible = task?.currentProgress === "release-flow" && task.releaseState === "pending-signature";
  const role = user?.roles.includes("super_admin") ? "super_admin" : user?.roles.includes("admin") ? "admin" : undefined;
  const signatures = report?.signatures ?? [];
  const signed = report?.approvalState === "signed";
  const mySignature = signatures.some(signature => signature.userId === user?.id);
  const roleSigned = signatures.some(signature => signature.role === role);
  const approvalLabel = report?.signingBlockedReason ? eligible ? "需要更新报告" : "历史报告" : signed ? "双签完成" : signatures.some(signature => signature.role === "admin") ? "待超管签发" : signatures.some(signature => signature.role === "super_admin") ? "待管理员签发" : "待双签";
  const signBlocked = !permissions.includes("report:sign") || !role ? "仅管理员和超管可签发"
    : mySignature ? "你已签发" : roleSigned ? `${role === "admin" ? "管理员" : "超管"}已签发`
    : !eligible ? "当前阶段不可签发" : report?.signingBlockedReason;
  const entryLabel = operation === "generate" ? "正在生成…" : operation === "sign" ? "正在签发…" : loadFailed ? "报告读取失败"
    : report ? report.signingBlockedReason && eligible && canGenerate ? "更新测试报告" : signed || signBlocked ? "查看测试报告" : "查看并签发" : eligible && canGenerate ? generationFailed ? "重试生成" : "生成测试报告" : "测试报告";
  const entryActionable = eligible && (report?.signingBlockedReason ? canGenerate : report ? !signed && !signBlocked : canGenerate);
  return { report, loading, operation, error: readError || error, loadFailed, generationFailed, canRead, canGenerate, eligible, signed, signatures, approvalLabel, signBlocked, entryLabel, entryActionable,
    reload,
    generate: async () => canGenerate ? mutate("generate", taskId!) : undefined,
    sign: async () => report && !signBlocked && !loading && !loadFailed ? mutate("sign", report.id) : undefined,
  };
}

export type TaskReportState = ReturnType<typeof useTaskReport>;
