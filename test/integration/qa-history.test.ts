import { assertActionNavigation } from "../helpers/dingtalk-navigation.js";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createDefaultRelayApplication, createRelayApplication } from "../../src/application.js";
import { createRelayServer } from "../helpers/authenticated-server.js";
import { createQaReportModule } from "../../src/reporting/module.js";
import { InMemoryQaReportRepository } from "../../src/reporting/repository.js";
import { createSnapshot, initialBaseline, reportScope } from "../../src/reporting/snapshot.js";
import { QaReportService } from "../../src/reporting/service.js";
import { CalendarProvider } from "../../src/reporting/calendar-provider.js";
import { CHINA_CALENDAR } from "../../src/reporting/calendar.js";
import { createDefaultNotificationService } from "../../src/notification-assembly.js";
import { InMemoryNotificationTaskRepository } from "../../src/notifications/repository.js";
import { qaAppConfig, qaAt, qaBug, qaData, qaSettings } from "../helpers/qa-snapshot-fixture.js";

describe("App/Web QA cards and read-only history", () => {
  it("preserves final delivery when a deterministic daily event is replayed after a crash", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: qaAt() });
    let sends = 0;
    t.mock.method(globalThis, "fetch", async () => { sends++; return Response.json({ errcode: 0 }); });
    const repository = new InMemoryNotificationTaskRepository();
    const notifications = createDefaultNotificationService(qaAppConfig, repository);
    const event = new QaReportService(qaSettings).event(createSnapshot(qaData(), qaSettings, qaAt()).digest);
    try {
      const first = await notifications.handle(event);
      const replay = await notifications.handle(event);
      assert.equal(sends, 1);
      assert.equal(replay[0]?.status, "sent");
      await repository.recordQueueResults([{ ...first[0]!, status: "queued" }]);
      assert.equal((await repository.findById(first[0]!.taskId))?.status, "sent");
    } finally { await notifications.close(); }
  });
  it("routes independent ActionCards to their own robots with their own mention policies", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: qaAt() });
    const sent: Array<{ token: string | null; body: any }> = [];
    t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
      const url = new URL(String(input));
      assert.equal(url.hostname, "oapi.dingtalk.com");
      sent.push({ token: url.searchParams.get("access_token"), body: JSON.parse(init.body) });
      return Response.json({ errcode: 0 });
    });
    const app = createDefaultRelayApplication(qaAppConfig);
    try {
      for (const profile of ["app", "web"] as const) {
        const settings = { ...qaSettings, profile };
        const snapshot = createSnapshot(qaData(), settings, qaAt());
        const event = new QaReportService(settings).event(snapshot.digest);
        await app.events.publish(event);
        await app.events.publish(event);
      }
      assert.equal(sent.length, 2);
      assert.equal(sent[0]?.token, "app-token");
      assert.deepEqual(sent[0]?.body.at, { isAtAll: true });
      assert.equal(sent[1]?.token, "web-token");
      assert.equal(sent[1]?.body.at, undefined);
      for (const { body } of sent) {
        assert.equal(body.msgtype, "actionCard");
        assert.equal(body.actionCard.singleTitle, undefined);
        assert.equal(body.actionCard.singleURL, undefined);
        assert.equal(body.actionCard.btns.length, 1);
        assert.equal(body.actionCard.btns[0].title, "查看日报明细");
        const navigation = new URL(body.actionCard.btns[0].actionURL);
        const target = new URL(navigation.searchParams.get("mobileLink")!).searchParams.get("url")!;
        assert.match(target, /date=2026-09-22/);
        assertActionNavigation(body.actionCard.btns[0], "查看日报明细", target, "window");
        const bugLink = new URL(body.actionCard.text.match(/\[#1\]\(([^)]+)\)/)![1]);
        assert.equal(bugLink.protocol, "dingtalk:");
        assert.equal(bugLink.searchParams.get("pc_slide"), "false");
        assert.equal(bugLink.searchParams.get("url"), "http://zentao.test/zentao/bug-view-1.html");
        assert.doesNotMatch(body.actionCard.text, /补发|\n---/);
      }
      const history = await app.capabilities.invoke("audit.events.query", { type: "qa_web_digest" }) as unknown[];
      assert.equal(history.length, 1);
    } finally { await app.dispose(); }
  });

  it("serves an escaped mobile-friendly HTML history page and exact historical comparisons without calling upstream", async () => {
    const repository = new InMemoryQaReportRepository();
    const source = qaData([qaBug(1, { title: '<script>alert("x")</script>', owner: "甲<&>" }),
      qaBug(2, { status: "resolved", resolution: "postponed" }), qaBug(3, { status: "closed" }),
      qaBug(4, { status: "resolved", resolution: "willnotfix" })]);
    const first = createSnapshot(source, qaSettings, qaAt());
    const next = createSnapshot(qaData([qaBug(1, { status: "resolved", resolution: "fixed", owner: "乙" }),
      qaBug(2, { status: "closed" }), qaBug(3, { status: "closed", priority: 0 }), qaBug(4, { status: "resolved", resolution: "duplicate" })]),
      qaSettings, qaAt("2026-09-23"), initialBaseline(first), first);
    next.digest.aiSummary = { status: "generated", items: [{ ref: "bug:1", text: "<b>摘要</b>" }],
      model: "test", apiStyle: "responses", generatedAt: next.collectedAt, promptVersion: "qaDigest-v3" };
    await repository.insert(first);
    await repository.insert(next);
    await repository.markQueued(next.scope, next.date, next.collectedAt);
    const app = createRelayApplication([createQaReportModule(qaAppConfig, undefined, repository, () => qaAt("2026-09-23"))]);
    const server = createRelayServer(qaAppConfig, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const response = await fetch(`${base}/reports/qa?profile=web&date=2026-09-22`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type")!, /text\/html/);
      assert.match(response.headers.get("content-security-policy")!, /default-src 'none'/);
      const text = await response.text();
      assert.match(text, /&lt;script&gt;/);
      assert.doesNotMatch(text, /<script>|private-token/);
      assert.match(text, /按项目查看/);
      const current = await (await fetch(`${base}/reports/qa?profile=web&all=1`)).text();
      assert.match(current, /&lt;b&gt;摘要&lt;\/b&gt;/);
      assert.match(current, /转待回归|已入队/);
      assert.match(current, /全部 BUG/);
      const result = await (await fetch(`${base}/api/v1/reports/qa/history?profile=web&date=2026-09-23&compare=2026-09-22`)).json() as any;
      assert.equal(result.comparison.delta.active, -1);
      assert.equal(result.snapshot.data[0].bugs[0].owner, "乙");
      assert.equal(result.baseline.bugs.length, 3);
      const recentResponse = await fetch(`${base}/api/v1/reports/qa/recent?profile=web&date=2020-01-01`);
      assert.equal(recentResponse.status, 200);
      const recent = await recentResponse.json() as any;
      assert.deepEqual(recent.window, { from: "2026-09-17", to: "2026-09-23" });
      assert.equal(recent.selectionReset, true);
      assert.equal(recent.snapshot.date, "2026-09-23");
      assert.equal(recent.snapshot.projects[0].bugs[0].owner, "乙");
      assert.equal(recent.baseline, undefined);
      assert.equal(recent.history, undefined);
      for (const query of ["profile=bad", "profile=web&scope=invalid", "profile=web&date=2026-02-30"]) {
        assert.equal((await fetch(`${base}/api/v1/reports/qa/recent?${query}`)).status, 400);
      }
      assert.equal((await fetch(`${base}/api/v1/reports/qa/recent?profile=app&scope=${first.scope}`)).status, 404);
      const original = await repository.get(first.scope, first.date);
      assert.equal(original?.data[0]?.bugs[0]?.owner, "甲<&>");
      for (const query of ["profile=bad", "profile=web&date=2026-02-30", "profile=web&date=x",
        "profile=web&scope=invalid", "profile=web&date=2026-09-23&compare=2026-09-24"]) {
        assert.equal((await fetch(`${base}/api/v1/reports/qa/history?${query}`)).status, 400);
      }
      assert.equal((await fetch(`${base}/api/v1/reports/qa/history?profile=web&date=2026-09-20`)).status, 404);
      assert.equal((await fetch(`${base}/api/v1/reports/qa/history?profile=app&scope=${first.scope}`)).status, 404);
      const appPage = await (await fetch(`${base}/reports/qa?profile=app`)).text();
      assert.match(appPage, /最近一周暂无日报/);
      assert.equal((await fetch(`${base}/api/v1/reports/qa/preview?profile=invalid`)).status, 400);
      assert.equal((await repository.list(first.scope)).length, 2);
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await app.dispose();
    }
    assert.equal(app.http.resolve("GET", "/reports/qa"), undefined);
  });

  it("handles empty snapshots, absent configurations, unavailable history and missing bugs without invented closure", async () => {
    const repo = new InMemoryQaReportRepository();
    const first = createSnapshot(qaData(), qaSettings, qaAt());
    const next = createSnapshot(qaData([]), qaSettings, qaAt("2026-09-23"), initialBaseline(first), first);
    await repo.insert(first);
    await repo.insert(next);
    const app = createRelayApplication([createQaReportModule({ ...qaAppConfig, qaReport: undefined }, undefined, repo, () => qaAt("2026-09-23"))]);
    const request = async (path: string) => app.http.resolve("GET", path.split("?")[0]!)!.handle({ method: "GET", url: new URL(path, "http://localhost"), headers: {}, body: {} });
    try {
      const page = await request("/reports/qa?profile=web");
      assert.match(String(page.body), /移出范围 \/ 待核实/);
      assert.doesNotMatch(String(page.body), /已闭环|首日未闭环清单/);
      assert.equal((await request("/reports/qa?profile=app")).status, 404);
      assert.equal((await request("/api/v1/reports/qa/recent?profile=app")).status, 404);
      repo.list = async () => { throw new Error("private database details"); };
      const failed = await request("/api/v1/reports/qa/history?profile=web");
      assert.equal(failed.status, 503);
      assert.doesNotMatch(JSON.stringify(failed.body), /private/);
      const recentFailed = await request("/api/v1/reports/qa/recent?profile=web");
      assert.equal(recentFailed.status, 503);
      assert.doesNotMatch(JSON.stringify(recentFailed.body), /private/);
    } finally { await app.dispose(); }
  });

  it("starts separate schedulers and exposes both scopes without leaking credentials", async t => {
    t.mock.method(CalendarProvider.prototype, "forYear", async () => CHINA_CALENDAR);
    const started: string[] = [], stopped: string[] = [];
    const app = createRelayApplication([createQaReportModule({ ...qaAppConfig,
      qaReport: { ...qaAppConfig.qaReport!, enabled: true }, webQaReport: { ...qaSettings, enabled: true } },
    (_queue, _run, _clients, _now, profile) => {
      started.push(profile!);
      return { status: async () => ({ state: "running" }), close: async () => { stopped.push(profile!); } };
    })]);
    try {
      await app.initialize();
      assert.deepEqual(started, ["app", "web"]);
      const status = await app.capabilities.invoke("reports.qa.status", {}) as any;
      assert.equal(status.profiles[1].scope, reportScope(qaSettings));
      assert.equal(status.profiles[1].channel, "dingtalk-astra-qa-web");
      assert.doesNotMatch(JSON.stringify(status), /private-token|web-secret/);
    } finally { await app.dispose(); }
    assert.deepEqual(stopped, ["app", "web"]);
  });
});
