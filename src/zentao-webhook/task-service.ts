import { createHash } from "node:crypto";
import type { AiSummaryGenerator } from "../ai/summary.js";
import type { DomainEvent } from "../events/types.js";
import type { ZentaoWebhookConfig } from "./config.js";
import type { ZentaoWebhookRepository } from "./repository.js";
import type { TaskCreatedPayload, TaskOpenedHook } from "./task-payload.js";
import { ZentaoTaskClient } from "./task-client.js";
import { collectTaskAttachments } from "./task-attachments.js";
import { summarizeTask } from "./task-summary.js";
import { DingTalkContactMcp, contactLookupStatus } from "../integrations/dingtalk-contact-mcp.js";

export class ZentaoTaskWebhookService {
  constructor(private readonly settings: ZentaoWebhookConfig,
    private readonly repository: ZentaoWebhookRepository<TaskCreatedPayload, TaskOpenedHook>,
    private readonly publish: (event: DomainEvent<TaskCreatedPayload>) => Promise<void>,
    private readonly createClient = () => new ZentaoTaskClient(settings.connection),
    private readonly summaries?: AiSummaryGenerator,
    private readonly collect = collectTaskAttachments) {}

  async accept(hook: TaskOpenedHook) {
    const eventId = createHash("sha256").update(`zentao:${this.settings.connection.baseUrl}:task:${hook.taskId}:opened`).digest("hex");
    const created = await this.repository.accept(eventId, { hook, receivedAt: new Date().toISOString(), attempts: 0 });
    return { accepted: true, duplicate: !created, eventId };
  }

  async drain(signal: AbortSignal, now = Date.now()): Promise<void> {
    if (!this.settings.tasks) return;
    for (const key of await this.repository.pending(now)) {
      if (signal.aborted) return;
      await this.repository.exclusive(key, async session => {
        const state = session.state;
        if (state.publishedAt || state.ignored || (state.nextAttemptAt ?? 0) > now) return;
        try {
          if (!state.frozen) {
            const client = this.createClient();
            await client.authenticate();
            const task = await client.taskDetail(state.hook.taskId);
            if (!this.settings.tasks!.projects.includes(task.projectId)) { state.ignored = true; await session.save(state); return; }
            const [projectName, names] = await Promise.all([client.projectName(task.projectId), client.userNames([task.creatorAccount, task.assigneeAccount])]);
            let assigneeUserId: string | undefined;
            let assigneeUserIdStatus: TaskCreatedPayload["assigneeUserIdStatus"] = "not_configured";
            if (this.settings.contactMcpUrl && names.get(task.assigneeAccount)) {
              const contacts = new DingTalkContactMcp(this.settings.contactMcpUrl, signal);
              try {
                await contacts.initialize();
                const ids = await contacts.searchUserIdsByName(names.get(task.assigneeAccount)!);
                assigneeUserIdStatus = contactLookupStatus(ids);
                assigneeUserId = ids.length === 1 ? ids[0] : undefined;
              } catch { assigneeUserIdStatus = "unavailable"; }
              finally { await contacts.close(); }
            } else if (!this.settings.contactMcpUrl) assigneeUserIdStatus = "not_configured";
            else assigneeUserIdStatus = "not_found";
            const attachments = await this.collect(task.attachments, (file, caller, max) => client.attachment(file, caller, max), this.settings.tasks!.ocr, signal);
            if (signal.aborted) return;
            const ai = await summarizeTask(task, attachments, this.summaries, signal);
            if (signal.aborted) return;
            state.frozen = { id: key, dedupKey: `zentao-task-opened:${key}`, source: "zentao", type: "zentao_task_created",
              occurredAt: state.hook.occurredAt ?? task.openedAt,
              payload: { task, projectName, creatorName: names.get(task.creatorAccount) || (task.creatorAccount ? "姓名未获取" : "未填写"),
                assigneeName: names.get(task.assigneeAccount) || (task.assigneeAccount ? "姓名未获取" : "未指派"),
                ...(assigneeUserId ? { assigneeUserId } : {}), assigneeUserIdStatus,
                attachments, aiSummary: ai.summary, aiFacts: ai.facts, url: new URL(`task-view-${task.id}.html#app=project`, this.settings.connection.baseUrl).href } };
            await session.save(state);
          }
          if (signal.aborted) return;
          await this.publish(state.frozen);
          state.publishedAt = new Date().toISOString(); delete state.lastError; delete state.nextAttemptAt;
          await session.save(state);
        } catch {
          state.attempts++; state.lastError = "ZenTao task processing unavailable; retrying";
          state.nextAttemptAt = Date.now() + Math.min(300_000, 5000 * 2 ** Math.min(state.attempts - 1, 6));
          await session.save(state);
        }
      });
    }
  }
}
