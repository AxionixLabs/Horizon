import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AiSummaryGenerator } from "../../src/ai/summary.js";
import { loadPipelineEvidenceConfig } from "../../src/pipeline/config.js";
import { deploymentDescription, parseFailureEvidence, redactEvidence } from "../../src/pipeline/evidence.js";
import { InMemoryPipelineRepository } from "../../src/pipeline/repository.js";
import { PipelineEvidenceService, pipelineKey } from "../../src/pipeline/service.js";
import { formatPipelineFailure } from "../../src/release-formatter.js";
import { summaryConfig, summaryResult } from "../helpers/ai-summary-fixture.js";
import { failureEvidence, pipelineEvent, project } from "../helpers/pipeline-fixture.js";
import type { DomainEvent } from "../../src/events/types.js";
import type { PipelineFailurePayload } from "../../src/events/pipeline.js";

const signal = () => new AbortController().signal;

describe("pipeline evidence", () => {
  it("requires a private token and exact project allowlist, bounds wait time", () => {
    assert.equal(loadPipelineEvidenceConfig({}), undefined);
    const valid = { PIPELINE_EVIDENCE_TOKEN: "x".repeat(32), PIPELINE_EVIDENCE_PROJECTS: project };
    assert.equal(loadPipelineEvidenceConfig(valid)?.waitMs, 30000);
    assert.equal(loadPipelineEvidenceConfig({ ...valid, PIPELINE_EVIDENCE_WAIT_MS: "0" })?.waitMs, 0);
    for (const patch of [{ PIPELINE_EVIDENCE_TOKEN: "short" }, { PIPELINE_EVIDENCE_TOKEN: "x ".repeat(32) },
      { PIPELINE_EVIDENCE_PROJECTS: "" }, { PIPELINE_EVIDENCE_PROJECTS: "https://bad" },
      { PIPELINE_EVIDENCE_WAIT_MS: "60001" }, { PIPELINE_EVIDENCE_WAIT_MS: "NaN" }]) {
      assert.throws(() => loadPipelineEvidenceConfig({ ...valid, ...patch }), /PIPELINE_EVIDENCE/);
    }
  });

  it("validates provenance and bounded input, omits unrecognized fields and credentials", () => {
    const data = { ...failureEvidence(), excerpt: "\x1b[31mfailed\nhttps://u:pass@host/?key=private\nAuthorization: Bearer secret-value\n", env: "do-not-store" };
    const normalized = parseFailureEvidence(data, [project]);
    assert.doesNotMatch(JSON.stringify(normalized), /secret-value|private|do-not-store|\[31m/);
    assert.equal(normalized.exitCode, 1);
    assert.equal(parseFailureEvidence({ ...data, exitCode: null }, [project]).exitCode, null);
    for (const bad of [null, [], { ...data, repository: "other/project" }, { ...data, jobId: -1 }, { ...data, commit: "wrong" },
      { ...data, exitCode: 0 }, { ...data, exitCode: 256 }, { ...data, schemaVersion: 2 }, { ...data, occurredAt: "bad" },
      { ...data, step: "" }, { ...data, excerpt: "x".repeat(17000) }, { ...data, excerpt: "\n".repeat(200) },
      { ...data, deployment: { ...data.deployment, rollback: "maybe" } }, { ...data, deployment: { ...data.deployment, observedRelease: "" } }]) {
      assert.throws(() => parseFailureEvidence(bad, [project]), /Invalid/);
    }
    assert.doesNotMatch(redactEvidence("-----BEGIN RSA PRIVATE KEY-----\nprivate-payload\n-----END RSA PRIVATE KEY-----\nsk-123456789abc"), /private-payload|sk-123/);
    assert.match(deploymentDescription(), /未知/);
    for (const rollback of ["failed", "not_available", "unknown"] as const) assert(deploymentDescription({ ...failureEvidence().deployment!, rollback }));
    assert.match(deploymentDescription({ ...failureEvidence().deployment!, activation: "succeeded" }), /后续步骤失败/);
  });

  for (const evidenceFirst of [true, false]) it(`joins evidence ${evidenceFirst ? "before" : "after"} webhook and suppresses duplicates after restart`, async () => {
    const repository = new InMemoryPipelineRepository();
    const published: DomainEvent<PipelineFailurePayload>[] = [];
    let calls = 0;
    const generator = new AiSummaryGenerator({ ...summaryConfig, summaries: { ...summaryConfig.summaries, pipelineFailure: true } }, async input => {
      calls++;
      assert.doesNotMatch(input.input, /gitlab.example|"repository"|"commit"/);
      return summaryResult("job:12", "建议查看健康检查端点响应。");
    });
    const create = () => new PipelineEvidenceService(repository, async event => { published.push(event); }, generator, 30000);
    const service = create();
    const event = pipelineEvent();
    if (evidenceFirst) await service.ingest(failureEvidence());
    await service.accept(event);
    if (!evidenceFirst) { await service.drain(signal()); assert.equal(published.length, 0); await service.ingest(failureEvidence()); }
    await Promise.all([service.ingest(failureEvidence()), service.accept(pipelineEvent()), create().drain(signal()), service.drain(signal())]);
    assert.equal(published.length, 1);
    assert.equal(calls, 1);
    assert.equal(published[0]!.payload.evidenceStatus, "complete");
    assert.equal(await create().accept(pipelineEvent()), event.id);
    await create().drain(signal(), Date.now() + 86400000);
    assert.equal(published.length, 1);
    const card = formatPipelineFailure(published[0]!.payload);
    assert.match(card.markdown, /AI 排查建议|old-release/);
    assert.match(card.actions![1]!.url, /\/jobs\/12$/);
    await assert.rejects(service.ingest({ ...failureEvidence(), commit: "b".repeat(40) }), /Invalid/);
  });

  it("falls back at the deadline, ignores wrong Job evidence, and stores late evidence without a second notification", async () => {
    const repository = new InMemoryPipelineRepository();
    const published: DomainEvent<PipelineFailurePayload>[] = [];
    let calls = 0;
    const service = new PipelineEvidenceService(repository, async event => { published.push(event); }, new AiSummaryGenerator(summaryConfig, async () => {
      calls++; return summaryResult("job:12");
    }), 30000);
    await service.ingest({ ...failureEvidence(), jobId: 99 });
    await service.accept(pipelineEvent());
    await service.drain(signal(), Date.now() + 31000);
    assert.equal(published[0]!.payload.evidenceStatus, "missing");
    assert.equal(calls, 0);
    assert.match(formatPipelineFailure(published[0]!.payload).markdown, /未取得步骤日志/);
    await service.ingest(failureEvidence());
    await service.drain(signal());
    assert.equal(published.length, 1);
    assert((await repository.read(pipelineKey(project, 34)))?.evidence[12]);
  });

  it("freezes an AI timeout before enqueue and recovers without regeneration", async () => {
    const repository = new InMemoryPipelineRepository();
    let calls = 0, attempts = 0;
    const generator = new AiSummaryGenerator({ ...summaryConfig, summaries: { ...summaryConfig.summaries, pipelineFailure: true, timeoutMs: 5 } },
      async (_input, signal) => { calls++; await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true })); throw new Error("private upstream error"); });
    const published: DomainEvent<PipelineFailurePayload>[] = [];
    const service = new PipelineEvidenceService(repository, async event => { published.push(structuredClone(event)); if (++attempts === 1) throw new Error("queue offline"); }, generator, 0);
    await service.accept(pipelineEvent());
    await service.ingest(failureEvidence());
    await service.drain(signal());
    await service.drain(signal(), Date.now() + 6000);
    assert.equal(calls, 1);
    assert.equal(published[0]!.payload.aiSummary?.status, "unavailable");
    assert.deepEqual(published[0], published[1]);
    assert.doesNotMatch(JSON.stringify(published), /private upstream error/);
  });

  it("keeps a stopped generation pending, handles partial reports and does not analyze empty logs", async () => {
    const repository = new InMemoryPipelineRepository();
    const published: DomainEvent<PipelineFailurePayload>[] = [];
    const abort = new AbortController();
    let calls = 0;
    const generator = new AiSummaryGenerator({ ...summaryConfig, summaries: { ...summaryConfig.summaries, pipelineFailure: true } }, async () => {
      calls++; abort.abort(); return summaryResult("job:12");
    });
    const service = new PipelineEvidenceService(repository, async event => { published.push(event); }, generator, 0);
    const event = pipelineEvent();
    event.payload.failures.push("another job failed");
    await service.accept(event);
    await service.ingest(failureEvidence());
    await service.drain(abort.signal);
    assert.equal(published.length, 0);
    assert.equal((await repository.read(pipelineKey(project, 34)))?.frozen, undefined);
    await service.drain(signal());
    assert.equal(published[0]!.payload.evidenceStatus, "partial");
    const second = pipelineEvent(); second.payload.pipelineId = 35;
    await service.accept(second);
    await service.ingest({ ...failureEvidence(), pipelineId: 35, excerpt: "" });
    await service.drain(signal());
    assert.equal(published[1]!.payload.aiSummary, undefined);
    assert.equal(calls, 2);
  });
});
