import { randomUUID } from "node:crypto";
import type { DomainEvent } from "../events/types.js";
import type { WebTaskSyncConfig } from "./config.js";
import type { SyncSession, SyncState, WebTaskSyncRepository } from "./repository.js";
import { formatWebTasks, tableUrl, type WebTaskBatch, type WebTaskSource } from "./tasks.js";
import { changes, snapshot } from "./snapshot.js";

export class WebTaskSyncService {
  readonly sourceKey: string;
  constructor(private readonly config: WebTaskSyncConfig, private readonly source: WebTaskSource,
    private readonly repository: WebTaskSyncRepository, private readonly publish: (event: DomainEvent<WebTaskBatch>) => Promise<void>,
    private readonly summarize?: (batch: WebTaskBatch, signal: AbortSignal) => Promise<WebTaskBatch>) {
    this.sourceKey = `${config.baseId}:${config.tableId}`;
  }

  async status() {
    const state = await this.repository.read(this.sourceKey);
    return { initialized: Boolean(state), initializedAt: state?.initializedAt, lastScannedAt: state?.lastScannedAt,
      knownTasks: Object.keys(state?.snapshots ?? {}).length, pendingBatches: state?.pending.length ?? 0 };
  }

  async preview(signal: AbortSignal, includeAi = false) {
    const tasks = await this.source.collect(signal);
    const state = await this.repository.read(this.sourceKey);
    const changed = state ? changes(tasks, state.snapshots) : [];
    // Before initialization this is a sample, never a promise to send historical records.
    let sample = (state ? changed : tasks).slice(0, 5);
    if (sample.length && this.source.enrich) sample = await this.source.enrich(sample, signal);
    let batch: WebTaskBatch = { tasks: sample, tableUrl: tableUrl(this.config), detectedAt: new Date().toISOString() };
    if (sample.length && includeAi && this.summarize) batch = await this.summarize(batch, signal);
    return { sendsMessage: false, baselinePending: !state, totalTasks: tasks.length,
      newTasks: changed.filter(task => task.change?.kind === "created").length,
      updatedTasks: changed.filter(task => task.change?.kind === "updated").length,
      sample: !state, ...(batch.aiSummary ? { aiSummary: batch.aiSummary } : {}), message: sample.length ? formatWebTasks(batch) : undefined };
  }

  private async drain(state: SyncState, session: SyncSession): Promise<void> {
    while (state.pending.length) {
      await this.publish(state.pending[0]!);
      state.pending.shift();
      await session.save(state);
    }
  }

  async poll(signal: AbortSignal): Promise<"baseline" | "scanned" | "busy"> {
    const result = await this.repository.exclusive(this.sourceKey, async session => {
      let state = session.state;
      if (state) await this.drain(state, session);
      const tasks = await this.source.collect(signal);
      signal.throwIfAborted();
      const now = new Date().toISOString();
      if (!state) {
        await session.save({ initializedAt: now, lastScannedAt: now,
          snapshots: Object.fromEntries(tasks.map(task => [task.id, snapshot(task)])), pending: [] });
        return "baseline" as const;
      }
      let changed = changes(tasks, state.snapshots);
      if (changed.length && this.source.enrich) changed = await this.source.enrich(changed, signal);
      signal.throwIfAborted();
      const pending: DomainEvent<WebTaskBatch>[] = [];
      // Bound message size; unusually large imports are split into groups of five.
      for (let offset = 0; offset < changed.length; offset += 5) {
        const id = randomUUID();
        let batch: WebTaskBatch = { tasks: changed.slice(offset, offset + 5), tableUrl: tableUrl(this.config), detectedAt: now };
        if (this.summarize) batch = await this.summarize(batch, signal);
        signal.throwIfAborted();
        pending.push({ id, type: "web_tasks", source: "dingtalk_table", occurredAt: now, dedupKey: `web-tasks:${id}`,
          payload: batch });
      }
      state = { ...state, lastScannedAt: now,
        snapshots: { ...state.snapshots, ...Object.fromEntries(tasks.map(task => [task.id, snapshot(task)])) }, pending };
      // Persist field fingerprints and outgoing events atomically before delivery. Restarts resume the same events.
      await session.save(state);
      await this.drain(state, session);
      return "scanned" as const;
    });
    return result ?? "busy";
  }
}
