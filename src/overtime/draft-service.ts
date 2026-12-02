import type { ApiPrincipal } from "../core/http-routes.js";
import type { PersonalTaskFacts } from "../work-facts/task-activity.js";
import { WorkflowRegistry } from "../workflows/registry.js";
import type { WorkflowRepository } from "../workflows/repository.js";
import { WorkflowService, type WorkflowOptions } from "../workflows/service.js";
import type { FactSnapshot, Identity, WorkAuthorizer, WorkModel, WorkRun } from "../workflows/types.js";
import { WorkflowError } from "../workflows/types.js";
import { exact, hash, id, object } from "../workflows/validation.js";
import { draftDay, OVERTIME_WORKFLOW, OVERTIME_WORKFLOW_VERSION, overtimeDraftWorkflow } from "./draft-workflow.js";
import type { OvertimeDraftView } from "./draft-types.js";
import { OVERTIME_ACCOUNT_CHANGED } from "./http-identity.js";

export const draftMessages: Record<string, string> = {
  account_changed: OVERTIME_ACCOUNT_CHANGED,
  invalid_input: "起草请求无效，请重新打开记录后再试",
  prompt_missing: "起草提示词尚未配置，请联系超管在 AI 能力设置中填写",
  personnel_unbound: "当前账号未绑定有效人员，请联系超管确认人员绑定后起草",
  fact_out_of_scope: "任务内容或人员归属已变化，请重新起草",
  fact_sources_changed: "当天任务记录已更新，请重新起草",
  draft_scope_changed: "取材规则已更新，请重新起草",
  disabled: "AI 起草尚未启用，可继续手动填写", access_denied: "当前账号没有起草或查看此草稿的权限",
  invalid_date: "请选择有效日期", no_work_facts: "当天没有可核实归属的本人进度记录，请手动填写",
  too_many_facts: "当天记录较多，暂时无法完整起草，请手动填写", model_context_limit: "当天资料较长，暂时无法完整起草，请手动填写",
  model_disabled: "AI 服务尚未启用", model_busy: "AI 服务繁忙，请稍后重新起草", model_stopped: "AI 服务已停止",
  invalid_model_output: "AI 返回的草稿不完整，本次未填入，请重新起草", generation_outcome_unknown: "上次生成中断，结果无法确认，请主动重新起草",
  idempotency_conflict: "这次请求的日期已变化，请重新起草", queue_full: "等待起草的人数较多，请稍后再试",
  run_unavailable: "草稿不存在或无权查看", run_conflict: "草稿状态已变化，请重新查看", interrupted: "生成已中断，请主动重新起草",
};
export const draftMessage = (code: string) => draftMessages[code] ?? "AI 草稿暂时无法生成，原有填写内容已保留";

export class OvertimeDraftService {
  readonly workflow: WorkflowService;
  private stopped = false;
  private pumping?: Promise<void>;
  constructor(private readonly facts: PersonalTaskFacts, private readonly repository: WorkflowRepository,
    private readonly resolvePrincipal: (id: string) => Promise<ApiPrincipal | undefined>, model: WorkModel, options: Partial<WorkflowOptions> = {},
    private readonly isEnabled: () => Promise<boolean> = async () => true,
    private readonly getPrompt: () => Promise<string> = async () => "") {
    const registry = new WorkflowRegistry(); registry.register(overtimeDraftWorkflow(facts));
    const access: WorkAuthorizer = async (identity, operation, request) => {
      if (request.workflowId !== OVERTIME_WORKFLOW || identity.kind !== "user" || request.owner.kind !== "user"
        || request.owner.id !== identity.id || request.scope.subjectIds.length !== 1 || request.scope.subjectIds[0] !== identity.id
        || ["approve", "execute"].includes(operation)) throw new WorkflowError("access_denied", 403);
      const user = await this.identity(identity);
      if (["submit", "generate"].includes(operation)) await this.requireEnabled();
      return user;
    };
    this.workflow = new WorkflowService(repository, registry, access, async (request, signal) => {
      await this.requireEnabled();
      const payload = JSON.parse(request.input) as { input: { date: string; writingPrompt: string; personnelId: string; personnelBinding: string }; snapshot: FactSnapshot };
      const checkScope = async () => {
        const principal = await this.identity({ kind: "user", id: payload.snapshot.scope.subjectIds[0]! });
        if (payload.snapshot.facts.some(fact => fact.data.personnelId !== payload.input.personnelId || fact.data.personnelBinding !== payload.input.personnelBinding)) throw new WorkflowError("fact_out_of_scope", 409);
        await this.facts.assertCurrent(principal, payload.snapshot);
      };
      await checkScope();
      const { writingPrompt, ...input } = payload.input;
      const result = await model({ ...request, instructions: `${request.instructions}\n\n平台配置的写作口径：\n${writingPrompt}`,
        input: JSON.stringify({ ...payload, input }) }, signal);
      await this.requireEnabled();
      await checkScope();
      try { const raw = JSON.parse(result.text) as { evidenceIds?: unknown }; if (!Array.isArray(raw.evidenceIds) || !raw.evidenceIds.length) throw new Error(); }
      catch { throw new WorkflowError("invalid_model_output", 502); }
      return result;
    }, options);
  }
  private async requireEnabled() { if (!await this.isEnabled()) throw new WorkflowError("disabled", 503); }
  private async identity(identity: Identity) {
    const user = identity.kind === "user" ? await this.resolvePrincipal(identity.id) : undefined;
    if (!user || user.passwordChangeRequired || !["overtime:read", "management:read"].every(permission => user.permissions.includes(permission))) throw new WorkflowError("access_denied", 403);
    return user;
  }
  async submit(identity: Identity, value: unknown) {
    const user = await this.identity(identity), input = object(value); exact(input, ["date", "requestId"]);
    await this.requireEnabled();
    const day = draftDay(input.date), requestId = id(input.requestId);
    if (!/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(requestId)) throw new WorkflowError("invalid_input");
    const key = `overtime:${requestId}`, previous = await this.repository.findRequest(identity, hash(key));
    if (previous) {
      if (previous.workflowId !== OVERTIME_WORKFLOW || previous.input.date !== day.date) throw new WorkflowError("idempotency_conflict", 409);
      this.kick(); return this.get(identity, previous.id);
    }
    const writingPrompt = (await this.getPrompt()).trim();
    if (!writingPrompt || writingPrompt.length > 8000) throw new WorkflowError("prompt_missing", 503);
    const facts = await this.facts.read(user, day.from, day.until);
    if (!facts.length) throw new WorkflowError("no_work_facts", 422);
    const result = await this.workflow.submit(identity, { workflowId: OVERTIME_WORKFLOW, version: OVERTIME_WORKFLOW_VERSION,
      input: { date: day.date, writingPrompt, personnelId: facts[0]!.data.personnelId, personnelBinding: facts[0]!.data.personnelBinding },
      scope: { subjectIds: [user.id], projectIds: [...new Set(facts.map(fact => fact.projectId!))].sort(), from: day.from, until: day.until } }, key);
    this.kick();
    return this.view(result.run);
  }
  async get(identity: Identity, runId: string) { return this.view(await this.workflow.get(identity, runId)); }
  async cancel(identity: Identity, runId: string, revision: number) { return this.view(await this.workflow.cancel(identity, runId, revision)); }
  private async view(run: WorkRun): Promise<OvertimeDraftView> {
    if (run.workflowVersion !== OVERTIME_WORKFLOW_VERSION) return { id: run.id, personId: run.owner.id, revision: run.revision, date: String(run.input.date),
      status: "failed", sources: [], message: draftMessage("draft_scope_changed") };
    if (run.status === "succeeded") {
      try {
        const principal = await this.identity(run.owner);
        if (!run.snapshot) throw new WorkflowError("fact_out_of_scope", 409);
        await this.facts.assertCurrent(principal, run.snapshot);
      } catch (error) {
        if (!(error instanceof WorkflowError) || !["fact_out_of_scope", "fact_sources_changed"].includes(error.code)) throw error;
        return { id: run.id, personId: run.owner.id, revision: run.revision, date: String(run.input.date), status: "failed", sources: [], message: draftMessage(error.code) };
      }
    }
    const status = run.status === "succeeded" || run.status === "cancelled" || run.status === "queued" ? run.status
      : ["collecting", "generating"].includes(run.status) ? "generating" : "failed";
    return { id: run.id, personId: run.owner.id, revision: run.revision, date: String(run.input.date), status,
      ...(status === "succeeded" && run.artifact ? { draft: { content: String(run.artifact.content.content), outcome: String(run.artifact.content.outcome) } } : {}),
      sources: (run.snapshot?.facts ?? []).filter(fact => run.artifact?.evidenceIds.includes(fact.id)).map(fact => ({ id: fact.id,
        project: String(fact.data.projectName), task: String(fact.data.taskTitle), platform: String(fact.data.platform), at: fact.occurredAt })),
      ...(run.error ? { message: draftMessage(run.error) } : {}) };
  }
  /** Called after an explicit submission and by recovery; only persisted requests are eligible. */
  kick() {
    if (this.stopped || this.pumping) return;
    this.pumping = (async () => { while (!this.stopped && await this.workflow.runNext()) { /* drain serially */ } })()
      .catch(() => { /* A transient storage error leaves the durable request for recovery. */ }).finally(() => { this.pumping = undefined; });
  }
  async close() { this.stopped = true; await this.workflow.close(); await this.pumping; }
}
