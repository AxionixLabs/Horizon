import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpZentaoBugsClient } from "../../src/zentao-bugs-events/client.js";
import type { LogAnalyzer } from "../../src/zentao-bugs-events/log-analysis.js";
import { ZentaoBugsEventsService } from "../../src/zentao-bugs-events/service.js";
import { InMemoryLogSubmissionRepository } from "../../src/zentao-bugs-events/submission-repository.js";
import { LogSubmissionConflict, ZentaoBugSubmissionService } from "../../src/zentao-bugs-events/submission-service.js";
import type { LogAnalysisDraft, ZentaoAttachmentCategory, ZentaoBugAttachment,
  ZentaoBugsClient } from "../../src/zentao-bugs-events/types.js";

function attachment(category: ZentaoAttachmentCategory, fileName: string, content: string,
  mediaType = category === "log" ? "text/plain" : "application/octet-stream"): ZentaoBugAttachment {
  return { category, fileName, mediaType, contentBase64: Buffer.from(content).toString("base64") };
}

const analysis: LogAnalysisDraft = {
  analysisType: "deterministic",
  title: "Test failure",
  summary: "Test summary",
  steps: [],
  actualResult: "failed",
  expectedResult: "passed",
  suspectedCause: "test",
  confidence: 0.8,
  applicationAttribution: { observedPids: [], probability: 0.9, reason: "test", evidence: [], competingCauses: [] },
  routing: { action: "create_bug", threshold: 0.9, reason: "test" },
  evidence: [],
  warnings: [],
  lineCount: 1,
  redacted: false,
  truncated: false,
};

const input = {
  submissionId: "phone-log-001",
  token: "private-zentao-token",
  productID: 1,
  assignedTo: "tester",
  type: "codeerror",
  fileName: "phone.log",
  content: "11-02 10:00:00.000 100 100 E App: failed",
};

async function until(service: ZentaoBugSubmissionService, status: string, submissionId = input.submissionId) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const value = await service.read(submissionId);
    if (value?.status === status) return value;
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  assert.fail(`submission did not reach ${status}`);
}

describe("ZenTao log submissions", () => {
  it("acknowledges before analysis and exposes the result through polling without persisting the token", async () => {
    let complete!: (value: LogAnalysisDraft) => void;
    const analyzer: LogAnalyzer = { analyze: () => new Promise(resolve => { complete = resolve; }) };
    const repository = new InMemoryLogSubmissionRepository();
    const service = new ZentaoBugSubmissionService(repository, analyzer);

    const accepted = await service.submit(input);
    assert.equal(accepted.status, "queued");
    assert.equal(accepted.submissionId, input.submissionId);
    await until(service, "analyzing");
    const stored = await repository.read(input.submissionId);
    assert.ok(stored);
    assert.doesNotMatch(JSON.stringify(stored), /private-zentao-token/);

    complete(analysis);
    const completed = await until(service, "analyzed");
    assert.equal(completed.analysis?.title, analysis.title);
    assert.equal(completed.error, undefined);
    await service.close();
  });

  it("persists a safe failure status and preserves submission idempotency", async () => {
    const analyzer: LogAnalyzer = { async analyze() { throw new Error("private upstream failure"); } };
    const service = new ZentaoBugSubmissionService(new InMemoryLogSubmissionRepository(), analyzer);

    assert.equal((await service.submit(input)).status, "queued");
    const failed = await until(service, "failed");
    assert.equal(failed.error, "AI log analysis unavailable");
    assert.doesNotMatch(JSON.stringify(failed), /private upstream failure|private-zentao-token/);
    const duplicate = await service.submit({ ...input, token: "refreshed-token" });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.status, "failed");
    await assert.rejects(service.submit({ ...input, content: "different" }), LogSubmissionConflict);
    await service.close();
  });

  it("requires the ZenTao token", async () => {
    const service = new ZentaoBugSubmissionService();
    await assert.rejects(service.submit({ ...input, token: "" }), { field: "token" });
    await service.close();
  });

  it("analyzes every log attachment but only stores recording metadata in the public result", async () => {
    let analyzedContent = "";
    let analyzedFileName = "";
    const analyzer: LogAnalyzer = { analyze(content, fileName) {
      analyzedContent = content;
      analyzedFileName = fileName;
      return analysis;
    } };
    const repository = new InMemoryLogSubmissionRepository();
    const service = new ZentaoBugSubmissionService(repository, analyzer);
    const attachments = [
      attachment("log", "before.log", "first log"),
      attachment("screen_recording", "recording.mp4", "binary-video", "video/mp4"),
      attachment("log", "after.log", "second log"),
    ];

    const accepted = await service.submit({ submissionId: "multi-001", token: "token", productID: 1, attachments });
    const completed = await until(service, "analyzed", "multi-001");
    assert.equal(accepted.attachments.length, 3);
    assert.ok(accepted.attachments.every(file => !("contentBase64" in file)));
    assert.match(analyzedContent, /first log/);
    assert.match(analyzedContent, /second log/);
    assert.doesNotMatch(analyzedContent, /binary-video/);
    assert.equal(analyzedFileName, "before.log, after.log");
    assert.equal(completed.attachments[1]?.category, "screen_recording");
    assert.equal((await repository.read("multi-001"))?.attachments.length, 3);
    await service.close();
  });

  it("requires one log attachment and unique file names", async () => {
    const service = new ZentaoBugSubmissionService();
    await assert.rejects(service.submit({ token: "token", productID: 1,
      attachments: [attachment("screen_recording", "recording.mp4", "video")] }), { field: "attachments.log" });
    await assert.rejects(service.submit({ token: "token", productID: 1, attachments: [
      attachment("log", "same.log", "one"), attachment("other", "SAME.LOG", "two"),
    ] }), { field: "attachments.fileName" });
    await service.close();
  });
});

describe("ZenTao request credentials", () => {
  const bug = { productID: 1, title: "Request token test", openedBuild: ["trunk"], severity: 3, pri: 3 };

  it("requires and passes the caller token separately from the BUG payload", async () => {
    let receivedToken = "";
    const client: ZentaoBugsClient = {
      async createBug(_input, token) {
        receivedToken = token;
        return { created: true, bugId: 42 };
      },
      async createBugWithFiles() {
        return { created: true, bugId: 42, attachments: [{ attached: true, fileName: "phone.log", fileId: 43 }] };
      },
      async attachFiles() { return [{ attached: true, fileName: "phone.log" }]; },
    };
    const service = new ZentaoBugsEventsService(client);

    assert.deepEqual(await service.create({ ...bug, token: "caller-token" }), { created: true, bugId: 42 });
    assert.equal(receivedToken, "caller-token");
    assert.throws(() => service.create(bug), { field: "token" });
  });

  it("uses the current caller token only in the upstream header", async () => {
    const requests: Array<{ headers: Headers; body: string }> = [];
    const request: typeof fetch = async (_url, init) => {
      requests.push({ headers: new Headers(init?.headers), body: String(init?.body) });
      return new Response(JSON.stringify({ status: "success", id: requests.length }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };
    const client = new HttpZentaoBugsClient({ url: "https://zentao.example/api.php/v2/bugs" }, request);

    await client.createBug(bug, "first-caller-token");
    await client.createBug(bug, "second-caller-token");

    assert.deepEqual(requests.map(item => item.headers.get("token")), ["first-caller-token", "second-caller-token"]);
    assert.ok(requests.every(item => !item.body.includes("caller-token")));
  });

  it("creates through a private ZenTao v1 product endpoint with the caller token", async () => {
    let requestedUrl = "";
    let requestedBody = "";
    let requestedToken = "";
    const request: typeof fetch = async (url, init) => {
      requestedUrl = String(url);
      requestedBody = String(init?.body);
      requestedToken = new Headers(init?.headers).get("token") ?? "";
      return new Response(JSON.stringify({ id: 43 }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);

    assert.deepEqual(await client.createBug(bug, "v1-caller-token"), { created: true, bugId: 43 });
    assert.equal(requestedUrl, "http://192.168.2.246/zentao/api.php/v1/products/1/bugs");
    assert.equal(requestedToken, "v1-caller-token");
    assert.equal(JSON.parse(requestedBody).productID, undefined);
  });

  it("creates a v21 BUG with categorized attachments in one multipart files[] request", async () => {
    const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
    const attachments = [
      attachment("log", "phone.log", "log content"),
      attachment("screen_recording", "recording.mp4", "video content", "video/mp4"),
      attachment("screenshot", "screen.png", "image content", "image/png"),
    ];
    const request: typeof fetch = async (url, init) => {
      requests.push({ url: String(url), init });
      const response = requests.length === 1 ? { result: "success", id: 4578 }
        : { id: 4578, files: { 8877: { id: 8877, title: "phone.log" },
          8878: { id: 8878, title: "recording.mp4" }, 8879: { id: 8879, title: "screen.png" } } };
      return new Response(JSON.stringify(response), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);

    assert.deepEqual(await client.createBugWithFiles(bug, attachments, "attachment-token"),
      { created: true, bugId: 4578, attachments: [
        { attached: true, fileName: "phone.log", fileId: 8877 },
        { attached: true, fileName: "recording.mp4", fileId: 8878 },
        { attached: true, fileName: "screen.png", fileId: 8879 },
      ] });
    assert.deepEqual(requests.map(item => item.url), [
      "http://192.168.2.246/zentao/bug-create-1--.json",
      "http://192.168.2.246/zentao/api.php/v1/bugs/4578",
    ]);
    const create = requests[0]!;
    const headers = new Headers(create.init?.headers);
    const form = create.init?.body as FormData;
    assert.equal(headers.get("token"), "attachment-token");
    assert.equal(headers.get("referer"), "http://192.168.2.246/zentao/bug-create-1--.html");
    assert.equal(headers.get("x-requested-with"), "XMLHttpRequest");
    assert.equal(create.init?.method, "POST");
    assert.match(new Request(create.url, create.init).headers.get("content-type") ?? "", /^multipart\/form-data; boundary=/);
    assert.equal(form.get("product"), "1");
    assert.deepEqual(form.getAll("files[]").map(file => (file as File).name),
      ["phone.log", "recording.mp4", "screen.png"]);
    assert.deepEqual(form.getAll("files[]").map(file => (file as File).type), ["text/plain", "video/mp4", "image/png"]);
    assert.deepEqual(form.getAll("openedBuild[]"), ["trunk"]);
    assert.equal(form.get("title"), "Request token test");
  });

  it("associates a temporary v21 upload with an existing BUG through one token session", async () => {
    const requests: Array<{ url: string; method: string; body: BodyInit | null | undefined }> = [];
    const request: typeof fetch = async (url, init) => {
      requests.push({ url: String(url), method: init?.method ?? "", body: init?.body });
      const response = requests.length === 1 ? { id: 8878 }
        : requests.length === 2 ? { id: 4581 }
          : { id: 4581, files: { 8878: { id: 8878, title: "phone.log" } } };
      return new Response(JSON.stringify(response), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);

    assert.deepEqual(await client.attachFiles(4581, [attachment("log", "phone.log", "log content")], "attachment-token"),
      [{ attached: true, fileName: "phone.log", fileId: 8878 }]);
    assert.deepEqual(requests.map(item => [item.method, item.url]), [
      ["POST", "http://192.168.2.246/zentao/api.php/v1/files"],
      ["PUT", "http://192.168.2.246/zentao/api.php/v1/bugs/4581"],
      ["GET", "http://192.168.2.246/zentao/api.php/v1/bugs/4581"],
    ]);
    const upload = requests[0]!.body as FormData;
    const uid = upload.get("uid");
    assert.equal((upload.get("imgFile") as File).name, "phone.log");
    assert.equal(JSON.parse(String(requests[1]!.body)).uid, uid);
  });

  it("does not report attachment success unless the BUG exposes the uploaded file", async () => {
    let call = 0;
    const request: typeof fetch = async () => {
      call++;
      const response = call === 1 ? { id: 8878 } : call === 2 ? { id: 4581 } : { id: 4581, files: [] };
      return new Response(JSON.stringify(response), { status: 200, headers: { "content-type": "application/json" } });
    };
    const client = new HttpZentaoBugsClient({
      url: "http://192.168.2.246/zentao/api.php/v1/products/",
    }, request);

    await assert.rejects(client.attachFiles(4581, [attachment("log", "phone.log", "log content")], "attachment-token"),
      /attachment could not be verified/);
    assert.equal(call, 3);
  });
});
