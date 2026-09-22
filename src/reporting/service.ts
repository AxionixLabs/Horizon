import { createHash } from "node:crypto";
import type { DomainEvent } from "../events/types.js";
import { buildDigest, type QaDigest } from "./digest.js";
import { isWorkday, shanghaiDateTime, type WorkCalendar } from "./calendar.js";
import type { QaReportConfig } from "./config.js";
import { ZentaoClient } from "./zentao.js";

export class QaReportService {
  constructor(readonly config: QaReportConfig, private readonly client = new ZentaoClient(config),
    private readonly clock: () => Date = () => new Date(),
    private readonly summarize?: (digest: QaDigest) => Promise<QaDigest>) {}

  async collect(includeAi = false): Promise<QaDigest> {
    await this.client.authenticate();
    const products = await this.client.products(this.config.products);
    const data = [];
    for (const product of products) data.push({ product, bugs: await this.client.bugs(product.id) });
    const digest = buildDigest(data, this.config.baseUrl, this.clock());
    return includeAi && this.summarize ? this.summarize(digest) : digest;
  }

  event(digest: QaDigest): DomainEvent<QaDigest> {
    const scope = createHash("sha256").update(JSON.stringify([...this.config.products].sort())).digest("hex").slice(0, 16);
    const key = `zentao:qa_digest:astra-qa-app:${digest.date}:${scope}:${digest.failed ? "failed" : "summary"}`;
    return { id: createHash("sha256").update(key).digest("hex"), type: "qa_digest", source: "zentao",
      occurredAt: digest.collectedAt, dedupKey: key, payload: digest };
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
  const workCalendar = "forYear" in calendar ? await calendar.forYear(Number(date.slice(0, 4))) : calendar;
  if (!isWorkday(date, workCalendar)) return "non-workday";
  let event = job.event;
  if (!event) {
    let digest: QaDigest;
    try { digest = await service.collect(true); }
    catch (error) {
      if (job.attemptsMade + 1 < job.maxAttempts) throw error;
      digest = { date, collectedAt: now().toISOString(), products: [], highlights: [], failed: true };
    }
    if (digest.date !== date || now().getTime() >= deadline) return "outside-delivery-window";
    event = service.event(digest);
    await job.save(event);
  }
  await publish(event);
  return event.payload.failed ? "failure-notice-queued" : "queued";
}
