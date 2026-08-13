import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, it } from "node:test";
import { createRelayServer } from "../src/server.js";

const config = { host: "127.0.0.1", port: 8000,
  dingTalkAccessToken: "token", dingTalkSecret: "SECsecret", timeoutMs: 1000 };

async function listen() {
  const server = createRelayServer(config);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  return { server, url: `http://127.0.0.1:${address.port}` };
}

describe("webhook relay", () => {
  it("relays a GitHub push without authentication", async () => {
    const originalFetch = globalThis.fetch;
    let dingText = "";
    globalThis.fetch = async (_input, init) => {
      const value = JSON.parse(String(init?.body)) as { markdown: { text: string } };
      dingText = value.markdown.text;
      return new Response(JSON.stringify({ errcode: 0 }), { status: 200 });
    };
    const { server, url } = await listen();
    try {
      const body = JSON.stringify({ ref: "refs/heads/main", repository: { name: "relayhub" },
        commits: [{ id: "abcdef123", message: "feat: relay" }] });
      const response = await originalFetch(`${url}/webhook`, { method: "POST", body,
        headers: { "x-github-event": "push" } });
      assert.equal(response.status, 200);
      assert.match(dingText, /feat: relay/);
    } finally {
      globalThis.fetch = originalFetch;
      server.close();
      await once(server, "close");
    }
  });

  it("relays a GitLab push without authentication", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ errcode: 0 }), { status: 200 });
    const { server, url } = await listen();
    try {
      const response = await originalFetch(`${url}/webhook`, { method: "POST", body: "{}",
        headers: { "x-gitlab-event": "Push Hook" } });
      assert.equal(response.status, 200);
    } finally {
      globalThis.fetch = originalFetch;
      server.close();
      await once(server, "close");
    }
  });
});
