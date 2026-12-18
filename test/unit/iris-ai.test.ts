import assert from "node:assert/strict";
import { it } from "node:test";
import { IrisSettingsService } from "../../src/ai-settings/iris-service.js";
import { MemoryIrisRepository } from "../../src/ai-settings/iris-repository.js";
import { productKeys } from "../../src/zentao-bugs-events/client.js";
import { AiLogAnalyzer } from "../../src/zentao-bugs-events/ai-log-analysis.js";
import { ChatCompletionsAdapter } from "../../src/ai/adapters/chat-completions.js";
import { ResponsesAdapter } from "../../src/ai/adapters/responses.js";
import { createAiModule } from "../../src/ai/module.js";
import { aiConfig, aiResponse } from "../helpers/ai-fixture.js";

it("resolves one active product and applies only its selected template and model to one-click requests", async () => {
  const projects = [{ id: "studio", name: "Neewer Studio", status: "active" }];
  const repository = new MemoryIrisRepository();
  const iris = new IrisSettingsService(repository, aiConfig, async () => projects);
  const defaults = await iris.read();
  assert.equal(await iris.resolve("Studio", productKeys), undefined);
  const update = {
    ...defaults,
    ai_service: { ...defaults.ai_service, AI_MODEL: "iris-model", AI_API_STYLE: "chat-completions",
      AI_REASONING_EFFORT: "medium", AI_API_KEY: "never-store" },
    ai_project_prompt_templates: { studio: [
      { id: "a", name: "模板一", prompt: "记录项目现场" },
      { id: "b", name: "模板二", prompt: "未选中模板" },
    ] },
  };
  await assert.rejects(iris.update({ ...update, ai_service: { ...update.ai_service, AI_BASE_URL: "https://bad.example" } }), /同源/);
  const results = await Promise.allSettled([iris.update(update), iris.update(update)]);
  assert.equal(results.filter(item => item.status === "fulfilled").length, 1);
  assert.doesNotMatch(JSON.stringify(await repository.read()), /never-store|AI_API_KEY/);
  assert.equal((await iris.resolve("Studio Tablet", productKeys))?.prompt, undefined);
  projects.push({ id: "duplicate", name: "Studio", status: "active" });
  assert.equal((await iris.resolve("Studio", productKeys))?.prompt, undefined);
  projects.pop();
  const switched = new IrisSettingsService(repository, { ...aiConfig, baseUrl: "https://new.example/v1" }, async () => projects);
  const migrated = await switched.resolve("Studio", productKeys);
  assert.equal(migrated?.profile.baseUrl, "https://new.example/v1");
  assert.equal(migrated?.prompt, "记录项目现场");

  const calls: { url: string; body: string }[] = [];
  const request: typeof fetch = async (url, options) => {
    calls.push({ url: String(url), body: String(options?.body) });
    return Response.json(aiResponse(String(url).endsWith("/responses") ? "responses" : "chat-completions"));
  };
  const { service } = createAiModule({ ai: aiConfig }, [new ChatCompletionsAdapter(aiConfig, request), new ResponsesAdapter(aiConfig, request)]);
  const analyzer = new AiLogAnalyzer((input, signal) => service.generate(input, signal), 30000, 2048, undefined, async product => {
    const settings = await iris.resolve(product, productKeys);
    return settings && { prompt: settings.prompt, generate: (input, signal) => service.generate(input, signal, settings.profile) };
  });
  for (const source of ["ai_one_click", "manual_review"] as const) {
    // Stop after capturing the outbound model request. The mock returns plain text.
    await assert.rejects(analyzer.analyze("error", "test.log", { submissionSource: source,
      prompt: { content: "客户端原文", targetApplication: "Studio", openedBuild: ["trunk"], sha256: "test" } }));
  }
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.url, "https://ai.example/v1/chat/completions");
  assert.match(calls[0]!.body, /记录项目现场/);
  assert.match(calls[0]!.body, /目标应用：Studio/);
  assert.match(calls[0]!.body, /客户端原文/);
  assert.doesNotMatch(calls[0]!.body, /未选中模板/);
  assert.equal(JSON.parse(calls[0]!.body).reasoning_effort, "medium");
  assert.equal(JSON.parse(calls[0]!.body).model, "iris-model");
  assert.equal(calls[1]!.url, "https://ai.example/v1/responses");
  assert.doesNotMatch(calls[1]!.body, /记录项目现场|iris-model/);
  await service.close();
});
