import type { DomainEvent, EventSource, EventType } from "../events/types.js";

export interface RenderedMessage {
  title: string;
  markdown: string;
  text?: string;
}

export interface DeliveryResult {
  channel: string;
  status: "sent" | "skipped" | "failed";
  sentAt: string;
  reason?: string;
  error?: string;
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
