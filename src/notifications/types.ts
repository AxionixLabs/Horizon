import type { DomainEvent, EventSource, EventType } from "../events/types.js";

export interface RenderedMessage {
  title: string;
  markdown: string;
  text?: string;
  atAll?: boolean;
  atUserIds?: string[];
  expiresAt?: string;
  actions?: Array<{ title: string; url: string }>;
}

export interface DeliveryResult {
  channel: string;
  status: "sent" | "skipped" | "failed";
  sentAt: string;
  reason?: string;
  error?: string;
}

export interface NotificationQueueResult {
  taskId: string;
  channel: string;
  status: "queued" | DeliveryResult["status"];
  recordedAt: string;
  jobId?: string;
  reason?: string;
  error?: string;
}

export interface NotificationQueueStatus {
  driver: "inline" | "redis";
  name: string;
  ready: boolean;
  paused: boolean;
  workers: number;
  counts: {
    waiting: number;
    active: number;
    delayed: number;
    completed: number;
    failed: number;
  };
}

export interface NotificationChannel {
  readonly name: string;
  send(message: RenderedMessage, event: DomainEvent): Promise<DeliveryResult>;
}

export interface NotificationRule {
  readonly id: string;
  readonly name: string;
  readonly eventTypes?: EventType[];
  readonly sources?: EventSource[];
  readonly repositories?: string[];
  readonly branches?: string[];
  readonly channels: string[];
  readonly dedupWindowMs?: number;
  render(event: DomainEvent): RenderedMessage;
}

export interface NotificationTask {
  id: string;
  ruleId: string;
  channel: string;
  message: RenderedMessage;
  event: DomainEvent;
  dedupKey: string;
  dedupWindowMs: number;
  createdAt: string;
}

export type NotificationTaskStatus =
  | "pending"
  | "queued"
  | "processing"
  | "retrying"
  | "sent"
  | "skipped"
  | "failed"
  | "cancelled"
  | "enqueue_failed";

export interface NotificationDeliveryRecord {
  id?: string;
  attempt: number;
  status: DeliveryResult["status"];
  error?: string;
  recordedAt: string;
  result: DeliveryResult;
}

export interface NotificationTaskRecord {
  task: NotificationTask;
  status: NotificationTaskStatus;
  jobId?: string;
  attemptsMade: number;
  lastError?: string;
  queuedAt?: string;
  completedAt?: string;
  updatedAt: string;
  deliveries?: NotificationDeliveryRecord[];
}

export interface NotificationTaskQuery {
  status?: NotificationTaskStatus;
  channel?: string;
  limit?: number;
}

export interface NotificationTaskMetrics {
  total: number;
  queued: number;
  processing: number;
  sent: number;
  failed: number;
  cancelled: number;
}
