import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Config } from "./config.js";
import { sendDingTalk } from "./dingtalk.js";
import { formatGitPush } from "./git-push-formatter.js";

const MAX_BODY_BYTES = 1024 * 1024;

function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += value.length;
    if (size > MAX_BODY_BYTES) throw new Error("request body exceeds 1 MiB");
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export function createRelayServer(config: Config): Server {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "GET" && url.pathname === "/health") {
      json(response, 200, { status: "ok" });
      return;
    }
    if (request.method !== "POST" || url.pathname !== "/webhook") {
      json(response, 404, { error: "not found" });
      return;
    }

    try {
      const body = await readBody(request);
      const githubEvent = request.headers["x-github-event"];
      const gitlabEvent = request.headers["x-gitlab-event"];
      if (githubEvent) {
        if (githubEvent !== "push") { json(response, 202, { ignored: true, reason: "not a push event" }); return; }
      } else if (gitlabEvent) {
        if (gitlabEvent !== "Push Hook" && gitlabEvent !== "Tag Push Hook") {
          json(response, 202, { ignored: true, reason: "not a push event" }); return;
        }
      } else {
        json(response, 400, { error: "unsupported webhook provider" }); return;
      }

      let payload: unknown;
      try { payload = JSON.parse(body.toString("utf8")); }
      catch { json(response, 400, { error: "invalid JSON" }); return; }
      const message = formatGitPush(payload);
      await sendDingTalk(config.dingTalkAccessToken, config.dingTalkSecret, message.title, message.markdown, config.timeoutMs);
      json(response, 200, { success: true, commits: message.commitCount });
    } catch (error) {
      console.error(error);
      json(response, 502, { error: error instanceof Error ? error.message : "relay failed" });
    }
  });
}
