export type Severity = "info" | "warning" | "error" | "critical";

export interface Notification {
  id: string;
  webhookId: string;
  event: string;
  title: string;
  body: string;
  severity: Severity;
  data: Record<string, unknown>;
  dedupKey: string;
  occurredAt: string;
  receivedAt: string;
}

export interface DeliveryJob {
  id: string;
  notification: Notification;
  channelId: string;
  attempt: number;
}

export interface HttpChannel {
  id: string;
  name: string;
  kind: "http";
  enabled: boolean;
  config: {
    url: string;
    headers?: Record<string, string>;
  };
}

export interface DingTalkChannel {
  id: string;
  name: string;
  kind: "dingtalk";
  enabled: boolean;
  config: {
    accessToken: string;
    secret: string;
  };
}

export type Channel = HttpChannel | DingTalkChannel;

export interface Webhook {
  id: string;
  name: string;
  key: string;
  secret: string;
  enabled: boolean;
  channelIds: string[];
  eventAllowlist: string[];
  provider?: "relay" | "github" | "gitlab";
  formatter?: "generic" | "github-gitlab-push";
}

export interface DeliveryRecord {
  jobId: string;
  notificationId: string;
  channelId: string;
  attempt: number;
  status: "pending" | "delivered" | "retrying" | "failed";
  statusCode?: number;
  error?: string;
  createdAt: string;
}

export interface Repository {
  initialize(): Promise<void>;
  close(): Promise<void>;
  getWebhookByKey(key: string): Promise<Webhook | null>;
  getChannel(id: string): Promise<Channel | null>;
  saveWebhook(webhook: Webhook): Promise<void>;
  saveChannel(channel: Channel): Promise<void>;
  appendDelivery(record: DeliveryRecord): Promise<void>;
  listDeliveries(notificationId: string): Promise<DeliveryRecord[]>;
}

export interface JobQueue {
  connect(): Promise<void>;
  close(): Promise<void>;
  enqueue(job: DeliveryJob): Promise<void>;
  reserve(timeoutSeconds: number): Promise<DeliveryJob | null>;
  ack(job: DeliveryJob): Promise<void>;
  retry(job: DeliveryJob, delayMs: number): Promise<void>;
  recover(): Promise<void>;
  isDuplicate(key: string, ttlSeconds: number): Promise<boolean>;
}
