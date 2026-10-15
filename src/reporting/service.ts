import { createHash } from "node:crypto";
import type { DomainEvent } from "../events/types.js";
import type { QaDigest } from "./digest.js";
import { isWorkday, shanghaiDateTime, type WorkCalendar } from "../integrations/work-calendar.js";
import type { QaReportConfig } from "./config.js";
import { ZentaoClient } from "./zentao.js";
import { InMemoryQaReportRepository, type QaReportRepository } from "./repository.js";
import { createSnapshot, previousDate, reportScope } from "./snapshot.js";

export class QaReportService {
  constructor(readonly config: QaReportConfig, private readonly client = new ZentaoClient(config),
    private readonly clock: () => Date = () => new Date(),
    private readonly summarize?: (digest: QaDigest) => Promise<QaDigest>,
    readonly repository: QaReportRepository = new InMemoryQaReportRepository()) {}

  get scope(): string { return reportScope(this.config); }

  async enrich(digest: QaDigest): Promise<QaDigest> { return this.summarize ? this.summarize(digest) : digest; }

  async collect(includeAi = false, persistDate?: string, repository = this.repository): Promise<QaDigest> {
    await this.client.authenticate();
    const products = await this.client.products(this.config.products);
    const data = [];
    for (const product of products) data.push({ product, bugs: await this.client.bugs(product.id) });
    await this.client.resolveOwners(data.flatMap(group => group.bugs));
    const now = this.clock();
    const date = shanghaiDateTime(now).slice(0, 10);
    const [baseline, yesterday, lastReport, weekAgo] = await Promise.all([repository.baseline(this.scope),
      repository.get(this.scope, previousDate(date)), repository.previousReport(this.scope, date),
      repository.get(this.scope, previousDate(date, 7))]);
    const snapshot = createSnapshot(data, this.config, now, baseline, yesterday, lastReport, weekAgo);
    if (persistDate === date && now.getTime() < Date.parse(`${date}T19:30:00+08:00`)) await repository.insert(snapshot);
    return includeAi ? this.enrich(snapshot.digest) : snapshot.digest;
  }

  event(digest: QaDigest): DomainEvent<QaDigest> {
    const scope = createHash("sha256").update(JSON.stringify([...this.config.products].sort())).digest("hex").slice(0, 16);
    const profile = this.config.profile ?? "app";
    const key = `zentao:qa_digest:astra-qa-${profile}:${digest.date}:${scope}:${digest.failed ? "failed" : "summary"}`;
    return { id: createHash("sha256").update(key).digest("hex"), type: profile === "web" ? "qa_web_digest" : "qa_digest", source: "zentao",
      occurredAt: digest.collectedAt, dedupKey: key, payload: { ...digest, profile } };
  }
}

export interface QaReportJob {
  scheduledAt: number;
  attemptsMade: number;
  maxAttempts: number;
  event?: DomainEvent<QaDigest>;
  save(event: DomainEvent<QaDigest>): Promise<void>;
}

/** Collection retries freeze the resulting event before notification enqueue retries. */
export async function processQaReport(
  job: QaReportJob, service: QaReportService, calendar: WorkCalendar | { forYear(year: number): Promise<WorkCalendar> },
  publish: (event: DomainEvent<QaDigest>) => Promise<void>, now: () => Date = () => new Date(),
): Promise<string> {
  const startedAt = now();
  if (!Number.isFinite(job.scheduledAt)) throw new Error("QA report is missing its scheduled time");
  const date = shanghaiDateTime(new Date(job.scheduledAt)).slice(0, 10);
  const deadline = Date.parse(`${date}T19:30:00+08:00`);
  const due = Date.parse(`${date}T17:30:00+08:00`);
  if (startedAt.getTime() < due || startedAt.getTime() >= deadline) return "outside-delivery-window";
  return await service.repository.exclusive(service.scope, async repository => {
    let snapshot = await repository.get(service.scope, date);
    if (snapshot?.queuedAt) return "already-queued";
    let event = snapshot?.event ?? job.event;
    let digest = snapshot?.digest;
    if (!event && !digest) {
      try { digest = await service.collect(false, date, repository); }
      catch (error) {
        if (job.attemptsMade + 1 < job.maxAttempts) throw error;
        digest = { date, collectedAt: now().toISOString(), profile: service.config.profile,
          products: [], highlights: [], failed: true };
      }
      snapshot = await repository.get(service.scope, date);
    }
    if ((event?.payload.date ?? digest!.date) !== date || now().getTime() >= deadline) return "outside-delivery-window";
    // Calendar failure pauses delivery, while complete daily evidence remains durable.
    const workCalendar = "forYear" in calendar ? await calendar.forYear(Number(date.slice(0, 4))) : calendar;
    if (!isWorkday(date, workCalendar)) return digest?.failed ? "collection-failed" : "snapshot-saved";
    if (!event) {
      event = service.event(await service.enrich(digest!));
      if (snapshot) await repository.freezeEvent(service.scope, date, event);
      await job.save(event);
    }
    if (now().getTime() >= deadline) return "outside-delivery-window";
    await publish(event);
    if (snapshot) await repository.markQueued(service.scope, date, now().toISOString());
    return event.payload.failed ? "failure-notice-queued" : "queued";
  }) ?? "busy";
}
