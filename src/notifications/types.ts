import type { DomainEvent, EventSource, EventType } from "../events/types.js";

export interface NotificationLink {
  url: string;
  openIn?: "browser" | "sidebar" | "window" | "workspace";
}

export interface RenderedMessage {
  title: string;
  markdown: string;
  text?: string;
  atAll?: boolean;
  atUserIds?: string[];
  expiresAt?: string;
  actions?: Array<NotificationLink & { title: string }>;
  links?: NotificationLink[];
  /** Frozen structured body for JSON delivery channels; never contains destination credentials. */
  data?: Record<string, unknown>;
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
  readonly matches?: (event: DomainEvent) => boolean;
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
  deliveryReceipt?: DeliveryResult;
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
  skipReason?: string;
  queuedAt?: string;
  completedAt?: string;
  updatedAt: string;
  deliveries?: NotificationDeliveryRecord[];
}

export interface NotificationTaskQuery {
  eventId?: string;
  eventRepository?: string;
  status?: NotificationTaskStatus;
  statuses?: NotificationTaskStatus[];
  channel?: string;
  limit?: number;
  updatedBefore?: string;
  oldestFirst?: boolean;
}

export interface NotificationTaskMetrics {
  total: number;
  queued: number;
  processing: number;
  sent: number;
  failed: number;
  cancelled: number;
  pending: number;
  skipped: number;
  expired: number;
  duplicates: number;
}
