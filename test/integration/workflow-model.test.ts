import assert from "node:assert/strict";
import { it } from "node:test";
import { RelayRuntime } from "../../src/core/runtime.js";
import { createAiModule } from "../../src/ai/module.js";
import { workflowModel } from "../../src/workflows/model.js";
import { WorkflowService } from "../../src/workflows/service.js";
import { aiConfig } from "../helpers/ai-fixture.js";
import { workAccess, workHarness, workInput, workPrincipal, workResult } from "../helpers/workflow-fixture.js";

it("composes a synthetic workflow through the existing AI service without real upstream calls", async () => {
  let calls = 0;
  const runtime = new RelayRuntime().register(createAiModule({ ai: aiConfig }, [{ apiStyle: "responses", generate: async (request, signal) => {
    calls++;
    assert.ok(signal instanceof AbortSignal);
    assert.match(request.instructions!, /untrusted data/);
    assert.match(request.input, /fact-1/);
    return workResult();
  } }]));
  const h = workHarness();
  const service = new WorkflowService(h.repository, h.registry, workAccess, workflowModel(runtime.capabilities));
  try {
    await service.submit(workPrincipal, workInput, "one");
    const run = await service.runNext();
    assert.equal(run?.status, "succeeded");
    assert.equal(run?.generation?.apiStyle, "responses");
    assert.equal(calls, 1);
    assert.equal(runtime.events.status().published, 0);
  } finally { await service.close(); await runtime.dispose(); }
});

it("an unavailable central AI service cannot bypass its configuration or fall back", async () => {
  const runtime = new RelayRuntime().register(createAiModule({ ai: { ...aiConfig, enabled: false } }, [{ apiStyle: "responses", generate: async () => { assert.fail("disabled AI called"); } }]));
  const h = workHarness();
  const service = new WorkflowService(h.repository, h.registry, workAccess, workflowModel(runtime.capabilities));
  try {
    await service.submit(workPrincipal, workInput, "one");
    const run = await service.runNext();
    assert.equal(run?.status, "failed");
    assert.equal(run?.error, "model_disabled");
    assert.equal(await service.runNext(), undefined);
    assert.equal(runtime.events.status().published, 0);
  } finally { await service.close(); await runtime.dispose(); }
});
