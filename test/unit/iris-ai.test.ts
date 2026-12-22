import assert from "node:assert/strict";
import { it } from "node:test";
import { IrisSettingsService } from "../../src/ai-settings/iris-service.js";
import { MemoryIrisRepository } from "../../src/ai-settings/iris-repository.js";
import { defaultIrisPrompts } from "../../src/ai-settings/iris-prompts.js";
import { promptAssignee } from "../../src/zentao-bugs-events/prompt-assignee.js";
import { mask } from "../../src/zentao-bugs-events/iris-history.js";
import { productKeys } from "../../src/zentao-bugs-events/client.js";
import { AiLogAnalyzer } from "../../src/zentao-bugs-events/ai-log-analysis.js";
import { ChatCompletionsAdapter } from "../../src/ai/adapters/chat-completions.js";
import { ResponsesAdapter } from "../../src/ai/adapters/responses.js";
import { createAiModule } from "../../src/ai/module.js";
import { aiConfig, aiResponse } from "../helpers/ai-fixture.js";

it("reads built-in prompts from old settings and rejects empty replacements", async () => {
  const repository = new MemoryIrisRepository();
  const iris = new IrisSettingsService(repository, aiConfig, async () => []);
  const initial = await iris.read();
  const legacy = JSON.parse(JSON.stringify(initial));
  delete legacy.ai_system_prompts;
  await repository.save(0, legacy);
  const view = await iris.read();
  assert.deepEqual(view.ai_system_prompts, defaultIrisPrompts);
  await assert.rejects(iris.update({ ...view, ai_system_prompts: { ...defaultIrisPrompts, manual_review: " " } }), /不能为空/);
  assert.equal((await iris.read()).revision, 1);
});

it("resolves and masks compact Iris settings independently of model output", () => {
  for (const line of ["2、android开发张三", "2、指派给张三"]) {
    const prompt = `平台：Android\n${line}\n补充说明：页面空白`;
    assert.equal(promptAssignee(prompt), "张三");
    assert.equal(promptAssignee(prompt, "李四"), "张三");
    assert.doesNotMatch(mask(prompt), /张三/);
  }
  assert.equal(promptAssignee("平台：iOS\n2、android开发张三", "张三"), undefined);
  assert.equal(promptAssignee("2、android开发人员"), undefined);
  assert.equal(promptAssignee("2、指派给待定"), undefined);
  assert.equal(promptAssignee("补充说明：\n2、指派给张三"), undefined);
  assert.equal(promptAssignee("平台：Desktop\n2、android开发张三\n3、iOS开发李四"), undefined);
});

it("uses unambiguous client developer settings even when screenshots report Desktop", () => {
  const screenshot = "平台：Desktop\r\n项目上下文使用规则\r\n2、安卓开发：张三\r\n补充说明：设备掉线\n负责人：李四";
  assert.equal(promptAssignee(screenshot), "张三");
  assert.equal(promptAssignee(screenshot, "李四"), "张三");
  assert.equal(promptAssignee("平台：Android\n安卓开发为张三；iOS开发：李四"), "张三");
  assert.equal(promptAssignee("平台：Desktop\n安卓开发：张三；iOS开发：李四", "张三"), undefined);
  assert.equal(promptAssignee("平台：iOS\n安卓开发：张三"), undefined);
  assert.equal(promptAssignee("安卓开发：xxx；iOS开发：xxx", "张三"), undefined);
  assert.equal(promptAssignee("3. Android 开发负责人为张三。\n4. iOS 开发负责人为张三。"), "张三");
});

it("resolves one active product and uses the correct system prompt for each analysis mode", async () => {
  const projects = [{ id: "studio", name: "Neewer Studio", status: "active" }];
  const repository = new MemoryIrisRepository();
  const iris = new IrisSettingsService(repository, aiConfig, async () => projects);
  const defaults = await iris.read();
  assert.equal(await iris.resolve("Studio", productKeys), undefined);
  const update = {
    ...defaults,
    ai_system_prompts: { ai_one_click: "自动规则测试", manual_review: "人工规则测试 N. 实际结果 N. 对应操作发生的实际结果" },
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
    return settings && { instructions: settings.instructions, prompt: settings.prompt,
      generate: (input, signal) => service.generate(input, signal, settings.profile) };
  });
  for (const source of ["ai_one_click", "manual_review"] as const) {
    // Stop after capturing the outbound model request. The mock returns plain text.
    await assert.rejects(analyzer.analyze("error", "test.log", { submissionSource: source,
      prompt: { content: "客户端原文", targetApplication: "Studio", openedBuild: ["trunk"], sha256: "test" } }));
  }
  assert.equal(calls.length, 2);
  assert.match(calls[0]!.body, /自动规则测试/);
  assert.match(calls[1]!.body, /人工规则测试/);
  for (const call of calls) {
    assert.doesNotMatch(call.body, /N\. (?:对应操作发生的)?实际结果/);
    assert.match(call.body, /禁止自动拼入标题/);
    assert.match(call.body, /1\. 点击保存后页面无响应/);
    assert.match(call.body, /只能填写一个纯姓名或原样的禅道账号/);
    assert.match(call.body, /「android开发李四」和「指派给李四」都只返回「李四」/);
    assert.match(call.body, /无法唯一确定时返回空字符串/);
  }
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
