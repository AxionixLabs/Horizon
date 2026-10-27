import { createHash } from "node:crypto";
import type { AiSummaryGenerator } from "../ai/summary.js";
import type { DomainEvent } from "../events/types.js";
import { ZentaoClient } from "../reporting/zentao.js";
import type { ZentaoWebhookConfig } from "./config.js";
import { parseBugPriorityChange, type BugCreatedPayload, type BugOpenedHook } from "./payload.js";
import type { ZentaoWebhookRepository } from "./repository.js";
import { summarizeBug } from "./insights.js";
import { DingTalkContactMcp, contactLookupStatus } from "../integrations/dingtalk-contact-mcp.js";

export class ZentaoWebhookService {
  constructor(private readonly settings: ZentaoWebhookConfig, private readonly repository: ZentaoWebhookRepository,
    private readonly publish: (event: DomainEvent<BugCreatedPayload>) => Promise<void>,
    private readonly createClient = () => new ZentaoClient(settings.connection),
    private readonly summaries?: AiSummaryGenerator) {}

  async accept(hook: BugOpenedHook) {
    const action = hook.action ?? "opened";
    const identity = action === "opened" ? `opened`
      : `edited:${hook.occurredAt ?? ""}:${hook.actor ?? ""}:${hook.comment ?? ""}:${hook.operationContent ?? ""}`;
    const eventId = createHash("sha256").update(`zentao:${this.settings.connection.baseUrl}:bug:${hook.bugId}:${identity}`).digest("hex");
    const created = await this.repository.accept(eventId, { hook, receivedAt: new Date().toISOString(), attempts: 0 });
    return { accepted: true, duplicate: !created, eventId };
  }

  async drain(signal: AbortSignal, now = Date.now()): Promise<void> {
    for (const key of await this.repository.pending(now)) {
      if (signal.aborted) return;
      await this.repository.exclusive(key, async session => {
        const state = session.state;
        if (state.publishedAt || state.ignored || (state.nextAttemptAt ?? 0) > now) return;
        try {
          if (!state.frozen) {
            const client = this.createClient();
            await client.authenticate();
            const detail = await client.bugDetail(state.hook.bugId);
            const groups = [];
            for (const group of this.settings.groups) {
              const product = (await client.products(group.products)).find(item => item.id === detail.bug.product);
              if (product) groups.push({ group: group.name, product });
            }
            if (groups.length > 1) throw new Error("Ambiguous product scope");
            if (!groups.length) { state.ignored = true; await session.save(state); return; }
            const people = await client.userNames([detail.openedByAccount, detail.bug.ownerAccount ?? ""]);
            const creatorName = people.get(detail.openedByAccount)
              || (detail.openedBy !== detail.openedByAccount ? detail.openedBy : "")
              || (detail.openedByAccount ? "姓名未获取" : "未填写");
            const assigneeName = people.get(detail.bug.ownerAccount ?? "")
              || (detail.bug.owner !== detail.bug.ownerAccount ? detail.bug.owner : "")
              || (detail.bug.ownerAccount ? "姓名未获取" : "未指派");
            let assigneeUserId: string | undefined;
            let assigneeUserIdStatus: BugCreatedPayload["assigneeUserIdStatus"] = "not_configured";
            if (this.settings.contactMcpUrl && assigneeName !== "姓名未获取" && assigneeName !== "未指派") {
              const contacts = new DingTalkContactMcp(this.settings.contactMcpUrl, signal);
              try {
                await contacts.initialize();
                const ids = await contacts.searchUserIdsByName(assigneeName);
                assigneeUserIdStatus = contactLookupStatus(ids);
                assigneeUserId = ids.length === 1 ? ids[0] : undefined;
              } catch { assigneeUserIdStatus = "unavailable"; }
              finally { await contacts.close(); }
            } else if (!this.settings.contactMcpUrl) assigneeUserIdStatus = "not_configured";
            else assigneeUserIdStatus = "not_found";
            if (signal.aborted) return;
            const action = state.hook.action ?? "opened";
            const updated = action === "edited";
            const previous = updated ? await this.repository.latestForBug(detail.bug.id, key) : undefined;
            const operationChange = parseBugPriorityChange(state.hook.operationContent);
            const previousBug = previous?.frozen?.payload as BugCreatedPayload | undefined;
            const priorityChanged = updated
              ? previousBug?.bug.priority !== undefined ? previousBug.bug.priority !== detail.bug.priority
              : operationChange ? operationChange.from !== operationChange.to && operationChange.to === detail.bug.priority : undefined
              : undefined;
            const ai = !updated || priorityChanged === true ? await summarizeBug(detail, this.summaries, signal) : undefined;
            if (signal.aborted) return;
            state.frozen = { id: key, dedupKey: `zentao-bug-${updated ? "edited" : "opened"}:${key}`, source: "zentao",
              type: updated ? "zentao_bug_updated" : "zentao_bug_created",
              occurredAt: state.hook.occurredAt
                ?? (updated && detail.bug.editedAt ? new Date(detail.bug.editedAt).toISOString() : new Date(detail.bug.openedAt).toISOString()),
              actor: state.hook.actor ?? detail.openedBy,
              payload: { bug: detail.bug, productName: groups[0]!.product.name, group: groups[0]!.group, openedBy: detail.openedBy,
                creatorName, assigneeName, ...(assigneeUserId ? { assigneeUserId } : {}), assigneeUserIdStatus,
                projectId: detail.projectId, projectName: detail.projectName, steps: detail.steps, aiSummary: ai?.summary, aiFacts: ai?.facts, action,
                ...(priorityChanged === undefined ? {} : { priorityChanged }),
                ...(state.hook.comment ? { comment: state.hook.comment } : {}),
                ...(state.hook.operationContent ? { operationContent: state.hook.operationContent } : {}),
                url: new URL(`bug-view-${detail.bug.id}.html`, this.settings.connection.baseUrl).href } };
            await session.save(state);
          }
          if (signal.aborted) return;
          await this.publish(state.frozen);
          state.publishedAt = new Date().toISOString();
          delete state.lastError;
          delete state.nextAttemptAt;
          await session.save(state);
        } catch {
          state.attempts++;
          state.lastError = "ZenTao webhook processing unavailable; retrying";
          state.nextAttemptAt = Date.now() + Math.min(300_000, 5000 * 2 ** Math.min(state.attempts - 1, 6));
          await session.save(state);
        }
      });
    }
  }
}
