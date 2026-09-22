import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sendDingTalk, sendDingTalkText, sendDingTalkCard, dingTalkBrowserUrl } from "../../src/dingtalk.js";

describe("DingTalk client", () => {
  it("sends UTF-8 markdown with signed query parameters", async () => {
    const originalFetch = globalThis.fetch;
    let requestUrl = "";
    let requestBody = "";
    globalThis.fetch = async (input, init) => {
      requestUrl = String(input);
      requestBody = String(init?.body);
      return new Response(JSON.stringify({ errcode: 0, errmsg: "ok" }), { status: 200 });
    };
    try {
      await sendDingTalk("token", "SECsecret", "title", "📦 message", 1000);
      const url = new URL(requestUrl);
      assert.equal(url.searchParams.get("access_token"), "token");
      assert(url.searchParams.has("timestamp"));
      assert(url.searchParams.has("sign"));
      assert.equal((JSON.parse(requestBody) as { markdown: { text: string } }).markdown.text, "📦 message");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("sends emoji notifications as plain text", async () => {
    const originalFetch = globalThis.fetch;
    let requestBody = "";
    globalThis.fetch = async (_input, init) => {
      requestBody = String(init?.body);
      return new Response(JSON.stringify({ errcode: 0, errmsg: "ok" }), { status: 200 });
    };
    try {
      await sendDingTalkText("token", "SECsecret", "title", "📦 message", 1000);
      assert.deepEqual(JSON.parse(requestBody), {
        msgtype: "text",
        text: { content: "📦 message" },
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("preserves group mentions and independent buttons on ActionCards", async () => {
    const originalFetch = globalThis.fetch;
    let body: any;
    globalThis.fetch = async (_input, init) => {
      body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ errcode: 0 }), { status: 200 });
    };
    try {
      const actions = [{ title: "网站", url: "https://example.com/" }, { title: "记录", url: "https://example.com/history" }];
      await sendDingTalkCard("token", "secret", "title", "content", actions, 1000, true);
      assert.equal(body.msgtype, "actionCard");
      assert.deepEqual(body.at, { isAtAll: true });
      assert.deepEqual(body.actionCard.btns, actions.map(action => ({ title: action.title, actionURL: action.url })));
      assert.equal(body.actionCard.singleURL, undefined);
      await sendDingTalkCard("token", "secret", "title", "content", actions, 1000);
      assert.equal(body.at, undefined);
    } finally { globalThis.fetch = originalFetch; }
  });

  it("keeps a single button independent from selectable card text and preserves mentions", async t => {
    let body: any;
    t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return Response.json({ errcode: 0 });
    });
    const markdown = "正文可以复制\n[#42](dingtalk://dingtalkclient/page/link?url=https%3A%2F%2Fzentao.test%2Fbug%2F42&pc_slide=false)";
    for (const [atAll, users] of [[false, []], [false, ["reviewer"]], [true, []]] as const) {
      await sendDingTalkCard("token", "secret", "title", markdown,
        [{ title: "查看明细", url: "https://example.com/report?date=2026-09-22" }], 1000, atAll, [...users]);
      assert.deepEqual(body.actionCard, { title: "title", text: markdown, btnOrientation: "1",
        btns: [{ title: "查看明细", actionURL: "https://example.com/report?date=2026-09-22" }] });
      assert.deepEqual(body.at, atAll ? { isAtAll: true }
        : users.length ? { isAtAll: false, atUserIds: ["reviewer"] } : undefined);
    }
  });

  it("opens BUG links in the PC browser without losing query, fragment or Markdown-sensitive characters", () => {
    const target = "http://zentao.test/zentao/bug-view-42.html?name=问题(待修复)&filter=a+b%20c&note=!'*#history";
    const href = dingTalkBrowserUrl(target);
    const link = new URL(href);
    assert.equal(link.protocol, "dingtalk:");
    assert.equal(link.hostname, "dingtalkclient");
    assert.equal(link.pathname, "/page/link");
    assert.equal(link.searchParams.get("url"), target);
    assert.equal(link.searchParams.get("pc_slide"), "false");
    assert.equal(link.searchParams.size, 2);
    assert.doesNotMatch(href, /[()!'*\s]/);
  });

  it("rejects malformed and unsuccessful DingTalk responses", async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () => new Response("not-json", { status: 200 });
      await assert.rejects(sendDingTalk("token", "secret", "title", "text", 1000), /invalid JSON/);

      globalThis.fetch = async () => new Response(JSON.stringify({ errcode: 310000, errmsg: "sign not match" }), { status: 200 });
      await assert.rejects(sendDingTalk("token", "secret", "title", "text", 1000), /310000.*sign not match/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
