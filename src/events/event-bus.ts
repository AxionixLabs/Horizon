import type { DomainEvent, EventType } from "./types.js";

export type EventHandler = (event: DomainEvent) => Promise<void> | void;

export class EventBus {
  private readonly handlers = new Map<EventType | "*", Set<EventHandler>>();
  private published = 0;
  private succeeded = 0;
  private failed = 0;
  private inFlight = 0;
  private lastPublishedAt?: string;

  subscribe(type: EventType | "*", handler: EventHandler): () => void {
    const handlers = this.handlers.get(type) ?? new Set<EventHandler>();
    handlers.add(handler);
    this.handlers.set(type, handlers);
    return () => handlers.delete(handler);
  }

  async publish(event: DomainEvent): Promise<void> {
    this.published += 1;
    this.inFlight += 1;
    this.lastPublishedAt = new Date().toISOString();
    const handlers = new Set([
      ...(this.handlers.get("*") ?? []),
      ...(this.handlers.get(event.type) ?? []),
    ]);
    try {
      await Promise.all([...handlers].map(async (handler) => handler(event)));
      this.succeeded += 1;
    } catch (error) {
      this.failed += 1;
      throw error;
    } finally {
      this.inFlight -= 1;
    }
  }

  status() {
    return { published: this.published, succeeded: this.succeeded, failed: this.failed,
      inFlight: this.inFlight, lastPublishedAt: this.lastPublishedAt };
  }
}
