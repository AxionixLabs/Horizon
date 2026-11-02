import { parseZentaoBugCreateInput } from "./payload.js";
import type { ZentaoBugAttachment, ZentaoBugAttachmentResult, ZentaoBugCreateResult, ZentaoBugsClient,
  ZentaoBugCreateWithAttachmentResult } from "./types.js";

export class ZentaoBugsEventsService {
  constructor(private readonly client: ZentaoBugsClient) {}

  create(input: unknown, signal?: AbortSignal): Promise<ZentaoBugCreateResult> {
    const request = parseZentaoBugCreateInput(input);
    return this.client.createBug(request.bug, request.token, signal);
  }

  createWithFiles(input: unknown, attachments: ZentaoBugAttachment[],
    signal?: AbortSignal): Promise<ZentaoBugCreateWithAttachmentResult> {
    const request = parseZentaoBugCreateInput(input);
    return this.client.createBugWithFiles(request.bug, attachments, request.token, signal);
  }

  attach(bugId: number, attachments: ZentaoBugAttachment[], token: string,
    signal?: AbortSignal): Promise<ZentaoBugAttachmentResult[]> {
    return this.client.attachFiles(bugId, attachments, token, signal);
  }
}
