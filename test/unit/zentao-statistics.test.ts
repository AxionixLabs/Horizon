import assert from "node:assert/strict";
import { it } from "node:test";
import { collectStatistics } from "../../src/zentao-statistics/payload.js";
import { submitStatistics } from "../../src/zentao-statistics/connector.js";
import { ZentaoStatisticsService } from "../../src/zentao-statistics/service.js";
import { InMemoryStatisticsRepository } from "../../src/zentao-statistics/repository.js";
import { statisticsConfig, statisticsNow, statisticsRequest } from "../helpers/zentao-statistics-fixture.js";

it("collects complete schema v2 App/Web counts including unassigned old bugs, but excludes closed/deleted bugs", async () => {
  const h = statisticsRequest();
  const payload = await collectStatistics(statisticsConfig, h.request, statisticsNow);
  assert.equal(payload.schemaVersion, 2);
  assert.equal(payload.date, "2026-10-24");
  assert.equal(payload.startedAt, "2026-10-24 17:00:00 +08:00");
  assert.equal(payload.productCount, 3);
  assert.deepEqual(payload.totals, { unclosed: 12, active: 3, regression: 3, postponed: 3, other: 3 });
  assert.equal(payload.groups[0]?.unclosed, 8);
  assert.equal(payload.groups[1]?.unclosed, 4);
  assert.equal(payload.products[1]?.productName, "NEEWER Flash");
  assert.equal(payload.products[0]?.recordKey, "zentao-bug-stats:2026-10-24:20");
  assert.equal(h.submitted.length, 0);
});

it("rejects partial pagination, duplicate IDs, changing page counts, overlapping groups and midnight collection", async () => {
  const duplicate = { ...statisticsConfig, groups: [{ name: "A", products: ["20"] }, { name: "B", products: ["20"] }] };
  await assert.rejects(collectStatistics(duplicate, statisticsRequest().request, statisticsNow), /multiple groups/);
  let times = 0;
  await assert.rejects(collectStatistics(statisticsConfig, statisticsRequest().request,
    () => new Date(times++ ? "2026-10-25T00:00:00+08:00" : "2026-10-24T23:59:00+08:00")), /midnight/);
  for (const scenario of ["empty", "duplicate", "changed"] as const) {
    const request: typeof fetch = async input => {
      const page = new URL(String(input)).searchParams.get("pageID");
      return Response.json({ status: "success", pager: { pageTotal: scenario === "changed" && page === "2" ? 3 : 2 },
        products: page === "1" ? [{ id: 20, name: "Studio Tablet" }]
          : scenario === "empty" ? [] : [{ id: scenario === "duplicate" ? 20 : 38, name: "Flash" }] });
    };
    await assert.rejects(collectStatistics(statisticsConfig, request, statisticsNow), /page|pagination/);
  }
});

it("stores failed collections without submitting zero counts and allows a successful retry", async () => {
  const repository = new InMemoryStatisticsRepository();
  const failed = statisticsRequest({ failProduct: 38 });
  const service = new ZentaoStatisticsService(statisticsConfig, repository, failed.request, statisticsNow);
  assert.equal(await service.latest(), undefined);
  await assert.rejects(service.process(statisticsNow().getTime()), /collection failed/);
  assert.equal(failed.submitted.length, 0);
  const run = await repository.latest(service.scope);
  assert.equal(run?.payload, undefined);
  assert.equal(run?.status, "failed");
  assert.doesNotMatch(JSON.stringify(run), /private/);
  const retry = new ZentaoStatisticsService(statisticsConfig, repository, statisticsRequest().request, statisticsNow);
  assert.equal(await retry.process(statisticsNow().getTime()), "accepted");
  assert.equal((await retry.latest())?.attempts, 2);
});

it("freezes counts before submission, reuses them after restart and deduplicates an accepted day", async () => {
  const repository = new InMemoryStatisticsRepository();
  const first = statisticsRequest({ post: async () => { throw new Error("private endpoint and upstream detail"); } });
  const service = new ZentaoStatisticsService(statisticsConfig, repository, first.request, statisticsNow);
  await assert.rejects(service.process(statisticsNow().getTime()), /not confirmed/);
  const retry = statisticsRequest({ failProduct: 20 });
  const restarted = new ZentaoStatisticsService(statisticsConfig, repository, retry.request, statisticsNow);
  assert.equal(await restarted.process(statisticsNow().getTime()), "accepted");
  assert.equal(retry.reads, 0);
  assert.deepEqual(retry.submitted, first.submitted);
  assert.equal(await restarted.process(statisticsNow().getTime()), "already-accepted");
  assert.equal(retry.submitted.length, 1);
  assert.equal((await restarted.latest())?.receipt?.httpStatus, 200);
  assert.equal((await restarted.latest())?.error, undefined);
  assert.doesNotMatch(JSON.stringify(await restarted.latest()), /private|connector.dingtalk.com/);
});

it("enforces daily time windows, independent destination scopes and concurrent run exclusion", async () => {
  const repository = new InMemoryStatisticsRepository();
  const h = statisticsRequest();
  const service = new ZentaoStatisticsService(statisticsConfig, repository, h.request, statisticsNow);
  assert.equal(await service.process(Number.NaN), "skipped-invalid-schedule");
  assert.equal(await service.process(Date.parse("2026-10-23T17:00:00+08:00")), "skipped-outside-window");
  for (const time of ["2026-10-24T16:59:00+08:00", "2026-10-24T19:00:00+08:00"]) {
    const outside = new ZentaoStatisticsService(statisticsConfig, repository, h.request, () => new Date(time));
    assert.equal(await outside.process(statisticsNow().getTime()), "skipped-outside-window");
  }
  const disabled = new ZentaoStatisticsService({ ...statisticsConfig, enabled: false }, repository, h.request, statisticsNow);
  assert.equal(await disabled.process(statisticsNow().getTime()), "disabled");
  const changed = new ZentaoStatisticsService({ ...statisticsConfig, webhookUrl: "https://connector.dingtalk.com/webhook/flow/new" }, repository);
  assert.notEqual(changed.scope, service.scope);
  await repository.exclusive(service.scope, "2026-10-24", async () => {
    assert.equal(await service.process(statisticsNow().getTime()), "busy");
  });
  assert.equal(h.reads, 0);
});

it("validates connector HTTP and business receipts without exposing response bodies or the secret URL", async () => {
  const payload = await collectStatistics(statisticsConfig, statisticsRequest().request, statisticsNow);
  for (const body of ["", '{"success":true}', '{"code":"OK"}', '{"errcode":0}']) {
    assert.deepEqual(await submitStatistics(statisticsConfig.webhookUrl!, payload, async (_input, init) => {
      assert.equal(init?.redirect, "error");
      assert.equal(init?.credentials, "omit");
      assert.equal(new Headers(init?.headers).get("token"), null);
      return new Response(body, { status: 202 });
    }), { status: "accepted", httpStatus: 202 });
  }
  for (const body of ['{"success":false}', '{"status":"FAIL"}', '{"errcode":1}', '{"code":403}', '[]', 'null', 'private text']) {
    await assert.rejects(submitStatistics(statisticsConfig.webhookUrl!, payload, async () => new Response(body)), /acceptance was not confirmed/);
  }
  await assert.rejects(submitStatistics(statisticsConfig.webhookUrl!, payload, async () => new Response("private", { status: 500 })), /acceptance was not confirmed/);
});
