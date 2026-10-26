import assert from "node:assert/strict";
import { it } from "node:test";
import { parseTaskOpenedHook, type TaskCreatedPayload, type TaskOpenedHook, type TaskAttachment } from "../../src/zentao-webhook/task-payload.js";
import { ZentaoTaskClient, responseBytes } from "../../src/zentao-webhook/task-client.js";
import { parseAttachment, runDocumentTool, type DocumentTool } from "../../src/zentao-webhook/attachment-parser.js";
import { collectTaskAttachments, externalDocument } from "../../src/zentao-webhook/task-attachments.js";
import { InMemoryZentaoWebhookRepository } from "../../src/zentao-webhook/repository.js";
import { ZentaoTaskWebhookService } from "../../src/zentao-webhook/task-service.js";
import { summarizeTask } from "../../src/zentao-webhook/task-summary.js";
import { taskConnectorPayload, zentaoTaskNotificationRules } from "../../src/zentao-webhook/task-notifications.js";
import { DingTalkContactMcp, contactLookupStatus } from "../../src/integrations/dingtalk-contact-mcp.js";
import { AiSummaryGenerator } from "../../src/ai/summary.js";
import { summaryConfig, summaryResult } from "../helpers/ai-summary-fixture.js";
import { taskConfig, taskHook, taskRequest } from "../helpers/zentao-task-fixture.js";

const settings = taskConfig.zentaoWebhook, signal = new AbortController().signal;
const file: TaskAttachment = { name: "需求.docx", url: "http://zentao.test/zentao/data/upload/test.docx", extension: "docx", source: "upload", size: 100 };
const png = Buffer.alloc(32);
Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png); png.writeUInt32BE(2, 16); png.writeUInt32BE(2, 20);

it("distinguishes task creation from BUG/project events and rejects invalid task identities", () => {
  assert.deepEqual(parseTaskOpenedHook(taskHook), { taskId: 932, actor: undefined, occurredAt: undefined });
  for (const body of [{ ...taskHook, action: "edited" }, { ...taskHook, objectType: "project" }]) assert.equal(parseTaskOpenedHook(body), undefined);
  for (const body of [null, [], {}, { ...taskHook, objectID: "bad" }, { ...taskHook, date: "bad" }]) assert.throws(() => parseTaskOpenedHook(body));
});

it("queries the directory MCP by assignee name and accepts only a unique user ID", async () => {
  const calls: Array<{ method: string; name?: string; args?: unknown }> = [];
  const request: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { method: string; params?: { name?: string; arguments?: unknown } };
    calls.push({ method: body.method, name: body.params?.name, args: body.params?.arguments });
    if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-03-26" } });
    if (body.method === "notifications/initialized") return new Response("");
    return Response.json({ jsonrpc: "2.0", id: 2, result: { structuredContent: { userId: ["ding-user-1", "ding-user-1"] }, isError: false } });
  };
  const client = new DingTalkContactMcp("https://mcp-gw.dingtalk.com/server/test?key=private", new AbortController().signal, request);
  await client.initialize();
  const ids = await client.searchUserIdsByName("李烜");
  assert.deepEqual(ids, ["ding-user-1"]);
  assert.deepEqual(calls.map(call => call.method), ["initialize", "notifications/initialized", "tools/call"]);
  assert.deepEqual(calls[2]?.args, { keyWord: "李烜" });
  assert.equal(contactLookupStatus(ids), "matched");
  assert.equal(contactLookupStatus([]), "not_found");
  assert.equal(contactLookupStatus(["a", "b"]), "ambiguous");
  await client.close();
});

it("normalizes authenticated task/project details, attachments and body links without trusting callback metadata", async () => {
  const client = new ZentaoTaskClient(settings.connection, taskRequest({
    openedBy: { account: "creator" }, assignedTo: { account: "wang" },
    files: { "1": { id: 1, name: "spec", extension: "DOCX", webPath: file.url, size: 20 }, "2": { id: 2, deleted: 1 } },
    desc: '<p>说明</p><a href="https://my.feishu.cn/docx/demo?a=1&amp;b=2">文档</a><img src="/zentao/data/upload/photo.png"><a href="javascript:alert(1)">忽略</a>',
  }));
  const task = await client.taskDetail(932);
  assert.equal(task.type, "request"); assert.equal(task.creatorAccount, "creator"); assert.equal(task.assigneeAccount, "wang");
  assert.equal(task.attachments.length, 3); assert.equal(task.attachments[1]?.source, "link");
  assert.equal(task.attachments[2]?.source, "image"); assert.equal(await client.projectName(40), "NEEWER Home");
  for (const override of [{ id: 933 }, { deleted: 1 }, { name: null }, { status: "unknown" }, { openedDate: "bad" }, { project: 0 }]) {
    await assert.rejects(new ZentaoTaskClient(settings.connection, taskRequest(override)).taskDetail(932));
  }
  for (const response of [new Response("PRIVATE", { status: 500 }), new Response("PRIVATE"), Response.json({ status: "fail", secret: "PRIVATE" })]) {
    await assert.rejects(new ZentaoTaskClient(settings.connection, async () => response).taskDetail(932), /task data unavailable/);
  }
  await assert.rejects(new ZentaoTaskClient(settings.connection, async () => Response.json({ status: "success", project: { id: 41, name: "bad" } })).projectName(40));
});

it("restricts credentialed downloads to ZenTao attachment paths and stops oversized streams", async () => {
  let calls = 0;
  const client = new ZentaoTaskClient(settings.connection, async (_input, init) => {
    calls++; assert.equal(new Headers(init?.headers).get("token"), "api-secret"); assert.equal(init?.redirect, "error");
    return new Response("content");
  });
  assert.equal((await client.attachment(file, signal, 100)).toString(), "content");
  for (const url of ["http://private.test/file", "http://zentao.test/zentao/user-delete-1.html", file.url + "?token=leak", "http://zentao.test/outside/file.txt"]) {
    await assert.rejects(client.attachment({ ...file, url }, signal, 100));
  }
  assert.equal(calls, 1);
  await assert.rejects(responseBytes(new Response("large", { headers: { "content-length": "999" } }), 10, signal));
  await assert.rejects(responseBytes(new Response("large"), 2, signal));
  await assert.rejects(responseBytes(new Response("data"), 100, AbortSignal.abort()));
});

it("reads Word text and OCR with bounded archive commands while never executing HTML", async () => {
  const calls: string[] = [];
  const tool: DocumentTool = async (command, args) => {
    calls.push(command + " " + args[0]);
    if (command === "tesseract") { assert(args.includes("chi_sim+eng")); return Buffer.from("图片上的规则"); }
    if (args[0] === "-tf") return Buffer.from("word/document.xml\nword/media/image1.png\n");
    if (args.at(-1) === "word/document.xml") return Buffer.from('<w:p><w:t>规则甲</w:t></w:p><w:p><w:t>规则乙</w:t></w:p>');
    return png;
  };
  const parsed = await parseAttachment(Buffer.from("zip"), "docx", true, signal, tool);
  assert.match(parsed.text, /规则甲\n规则乙/); assert.match(parsed.text, /图片上的规则/);
  assert.equal(parsed.images, 1); assert.equal(parsed.imagesRead, 1); assert.equal(parsed.partial, false);
  const html = await parseAttachment(Buffer.from('<main>静态规则</main><script>throw Error("EXECUTED")</script>'), "html", false, signal);
  assert.equal(html.text, "静态规则"); assert(!html.text.includes("EXECUTED"));
  assert.equal((await parseAttachment(Buffer.from("simple"), "txt", false, signal)).text, "simple");
  assert.equal((await parseAttachment(Buffer.from("unknown"), "exe", false, signal)).reason, "unsupported_format");
  assert.equal((await runDocumentTool(process.execPath, ["-e", "process.stdout.write('tool-ok')"], signal)).toString(), "tool-ok");
  await assert.rejects(runDocumentTool(process.execPath, ["-e", "setTimeout(()=>{},10000)"], AbortSignal.abort()));
});

it("handles RAR prototype text and flags unsafe, encrypted, oversized or partially read archives", async () => {
  const single: DocumentTool = async (_command, args) => Buffer.from(args[0] === "-tf" ? "原型.html\n" : "<p>页面说明</p><script>secret()</script>");
  assert.match((await parseAttachment(Buffer.from("rar"), "rar", false, signal, single)).text, /页面说明/);
  const multiple: DocumentTool = async (_command, args) => Buffer.from(args[0] === "-tf" ? "a.txt\nb.exe\n" : "text");
  const partial = await parseAttachment(Buffer.from("zip"), "zip", false, signal, multiple);
  assert.equal(partial.partial, true); assert.equal(partial.reason, "unsupported_member");
  for (const names of ["../secret.txt", "/etc/passwd", "C:\\secret.txt", Array.from({ length: 257 }, (_, i) => i + ".txt").join("\n")]) {
    await assert.rejects(parseAttachment(Buffer.from("zip"), "zip", false, signal, async () => Buffer.from(names)), /Unsafe/);
  }
  await assert.rejects(parseAttachment(Buffer.from("zip"), "docx", false, signal, async () => Buffer.from("missing.xml")), /Invalid Word/);
  await assert.rejects(parseAttachment(Buffer.from("encrypted"), "rar", false, signal, async () => { throw Error("encrypted"); }));
  const truncated = await parseAttachment(Buffer.from("字".repeat(13000)), "txt", false, signal);
  assert.equal(truncated.truncated, true); assert.equal(truncated.text.length, 12000);
  assert.equal((await parseAttachment(png, "png", false, signal)).imagesRead, 0);
  assert.equal((await parseAttachment(png, "png", true, signal, async () => { throw Error("no OCR"); })).reason, "ocr_unavailable");
  assert.equal((await parseAttachment(png, "png", true, signal, async () => Buffer.alloc(0))).reason, "ocr_no_text");
  assert.equal((await parseAttachment(Buffer.from("bad"), "png", true, signal)).reason, "images_not_read");
});

it("reads only public approved document hosts, identifies auth/dynamic pages and sends no ZenTao credentials", async () => {
  const request: typeof fetch = async (_input, init) => {
    assert.equal(new Headers(init?.headers).get("token"), null); assert.equal(init?.credentials, "omit");
    return new Response("<main>" + "文档规则".repeat(100) + "</main>");
  };
  assert.match(await externalDocument("https://my.feishu.cn/docx/test", signal, request), /文档规则/);
  await assert.rejects(externalDocument("https://evil.test/doc", signal, request), /external_host/);
  await assert.rejects(externalDocument("https://modao.cc/test", signal, async () => new Response("", { status: 302, headers: { location: "http://127.0.0.1/secret" } })), /external_host/);
  await assert.rejects(externalDocument("https://modao.cc/test", signal, async () => new Response("登录后查看")), /access_required/);
  await assert.rejects(externalDocument("https://modao.cc/test", signal, async () => new Response("<script>render()</script>")), /dynamic/);
  await assert.rejects(externalDocument("https://modao.cc/test", signal, async () => new Response("private", { status: 403 })), /access_unavailable/);
  await assert.rejects(externalDocument("https://modao.cc/test", signal, async () => new Response("", { status: 302, headers: { location: "/again" } })), /redirect_limit/);
});

it("preserves every attachment reading outcome and keeps partial or unavailable sources out of unsupported claims", async () => {
  const parsed = { text: "规则", images: 0, imagesRead: 0, partial: false, truncated: false };
  const files = [file, { ...file, extension: "exe" }, { ...file, size: 9 * 1024 * 1024 }, { ...file, source: "link" as const, url: "https://modao.cc/test" }];
  const results = await collectTaskAttachments(files, async () => Buffer.from("doc"), true, signal, async () => parsed,
    async () => { throw Error("external_access_required"); });
  assert.deepEqual(results.map(item => item.status), ["parsed", "unsupported", "unavailable", "unavailable"]);
  assert.equal(results[3]?.reason, "external_access_required");
  const failure = await collectTaskAttachments([file], async () => { throw Error("PRIVATE URL"); }, true, signal);
  assert.equal(failure[0]?.reason, "read_or_parse_failed"); assert(!JSON.stringify(failure).includes("PRIVATE"));
  const limits = await collectTaskAttachments(Array.from({ length: 13 }, () => file), async () => Buffer.from("doc"), false, signal, async () => parsed);
  assert.equal(limits[12]?.reason, "collection_limit");
  assert.equal((await collectTaskAttachments([file], async () => Buffer.from("doc"), false, AbortSignal.abort()))[0]?.reason, "collection_limit");
  const empty = await collectTaskAttachments([file], async () => Buffer.from("doc"), true, signal, async () => ({ ...parsed, text: "" }));
  assert.equal(empty[0]?.status, "unavailable");
  const link = await collectTaskAttachments([{ ...file, source: "link" }], async () => Buffer.alloc(0), false, signal, undefined, async () => "a".repeat(13000));
  assert.equal(link[0]?.status, "partial");
});

it("freezes task facts, attachments and AI once, routes to both destinations and deduplicates after retry and restart", async () => {
  const repository = new InMemoryZentaoWebhookRepository<TaskCreatedPayload, TaskOpenedHook>();
  let collected = 0, generated = 0, published = 0;
  const generator = new AiSummaryGenerator({ ...summaryConfig, summaries: { ...summaryConfig.summaries, zentaoTask: true } }, async () => {
    generated++; return summaryResult("summary", "接入设备并支持连接控制");
  });
  const service = new ZentaoTaskWebhookService(settings, repository, async () => { if (++published === 1) throw Error("queue"); },
    () => new ZentaoTaskClient(settings.connection, taskRequest()), generator,
    async () => { collected++; return [{ ...file, text: "附件规则", status: "parsed", images: 1, imagesRead: 1, truncated: false }]; });
  const accepted = await service.accept(parseTaskOpenedHook(taskHook)!);
  await service.drain(signal);
  const pending = (await repository.read(accepted.eventId))!;
  assert.equal(pending.attempts, 1); assert.equal(pending.frozen?.payload.projectName, "NEEWER Home");
  assert.equal(pending.frozen?.payload.creatorName, "测试员"); assert.equal(pending.frozen?.payload.assigneeName, "王工");
  await service.drain(signal, pending.nextAttemptAt! + 1);
  assert.equal(collected, 1); assert.equal(generated, 1); assert((await repository.read(accepted.eventId))?.publishedAt);
  const restarted = new ZentaoTaskWebhookService(settings, repository, async () => { throw Error("duplicate"); });
  assert.equal((await restarted.accept({ taskId: 932 })).duplicate, true); await restarted.drain(signal);
  const event = pending.frozen!, rules = zentaoTaskNotificationRules(true, true);
  assert.equal(rules.length, 2); assert.deepEqual(rules.map(rule => rule.channels), [["dingtalk-zentao-test"], ["dingtalk-zentao-connector"]]);
  const message = rules[0]!.render(event); assert.equal(message.atAll, false); assert.equal(message.actions?.length, 1);
  assert.match(message.markdown, /任务摘要[\s\S]*附件[\s\S]*创建人：测试员/);
  const data = taskConnectorPayload(event); assert.equal(data.eventType, "task.created"); assert.equal(data.taskType, "request");
  assert.equal(data.aiStatus, "generated"); assert(!JSON.stringify(data).includes("creatorAccount"));
  assert.equal(data.assigneeUserId, ""); assert.equal(data.assigneeUserIdStatus, "not_configured");
  assert.deepEqual(zentaoTaskNotificationRules(false, true), []);
  assert.equal(zentaoTaskNotificationRules(true, false).length, 1);
  const facts = await new ZentaoTaskClient(settings.connection, taskRequest()).taskDetail(932);
  const invalid = await summarizeTask(facts, [], new AiSummaryGenerator({ ...summaryConfig, summaries: { ...summaryConfig.summaries, zentaoTask: true } },
    async () => summaryResult("rules")), signal);
  assert.equal(invalid.summary?.status, "unavailable");
  const bounded = await summarizeTask({ ...facts, description: "x".repeat(5000) }, Array.from({ length: 4 }, () => ({ ...file, text: "y".repeat(15000), status: "partial" as const, images: 0, imagesRead: 0, truncated: true })), undefined, signal);
  assert.equal(bounded.facts.truncated, true); assert(JSON.stringify(bounded.facts).length < 24000);
  const sharedLink = await summarizeTask({ ...facts, description: "目标：设备接入\n原型图：https://modao.cc/prototype/demo #NF26-分享\n功能：支持设备分享" }, [], undefined, signal);
  assert(!sharedLink.facts.description.includes("#NF26-分享"));
  assert.match(sharedLink.facts.description, /目标：设备接入/);
  assert.match(sharedLink.facts.description, /功能：支持设备分享/);
});

it("ignores tasks outside configured projects and preserves collection failures without sending invented summaries", async () => {
  for (const project of [999, 40]) {
    const repository = new InMemoryZentaoWebhookRepository<TaskCreatedPayload, TaskOpenedHook>();
    let published = 0;
    const service = new ZentaoTaskWebhookService(settings, repository, async () => { published++; },
      () => new ZentaoTaskClient(settings.connection, project === 999 ? taskRequest({ project }) : async () => { throw Error("PRIVATE"); }));
    const { eventId } = await service.accept({ taskId: 932 }); await service.drain(signal);
    const state = (await repository.read(eventId))!;
    assert.equal(published, 0); assert(!JSON.stringify(state).includes("PRIVATE"));
    assert.equal(project === 999 ? state.ignored : state.attempts, project === 999 ? true : 1);
    await service.drain(AbortSignal.abort());
  }
});
