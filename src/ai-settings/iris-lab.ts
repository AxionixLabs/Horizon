import type { AiService } from "../ai/service.js";
import type { AiConfig } from "../ai/config.js";
import { MAX_AI_IMAGES, MAX_AI_IMAGE_BYTES, type AiTextRequest } from "../ai/types.js";
import { AiLogAnalyzer, InvalidAiLogAnalysis } from "../zentao-bugs-events/ai-log-analysis.js";
import { productKeys } from "../zentao-bugs-events/client.js";
import { analysisContext, analysisInput } from "../zentao-bugs-events/submission-service.js";
import { classifySubmissionFailure } from "../zentao-bugs-events/submission-failure.js";
import type { LogAnalysisContext } from "../zentao-bugs-events/log-analysis.js";
import type { LogAnalysisDraft, LogSubmissionRecord } from "../zentao-bugs-events/types.js";
import { mask, summary, type HistoryItem } from "../zentao-bugs-events/iris-history.js";
import type { IrisSettingsService } from "./iris-service.js";
import { AiSettingsError } from "./service.js";

interface History {
  read(id: string): Promise<LogSubmissionRecord | undefined>;
  history(since: string): Promise<HistoryItem[]>;
}

function object(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AiSettingsError("调试参数无效。");
  return value as Record<string, unknown>;
}

function field(value: unknown, limit: number) {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > limit || value.includes("\0")) throw new AiSettingsError("请检查输入格式及长度。");
  return value.trim();
}

function sample(body: Record<string, unknown>) {
  const content = field(body.log, 2_000_000);
  const prompt = field(body.prompt, 16000);
  const project = field(body.project, 128);
  const images = body.images ?? [];
  if (!Array.isArray(images) || images.length > MAX_AI_IMAGES) throw new AiSettingsError("最多上传 4 张截图。");
  let size = 0;
  const referenceImages: LogAnalysisContext["referenceImages"] = images.map((raw, index) => {
    const image = object(raw);
    const contentBase64 = field(image.contentBase64, MAX_AI_IMAGE_BYTES * 2);
    const bytes = Buffer.from(contentBase64, "base64");
    size += bytes.length;
    const mediaType = image.mediaType;
    if (size > MAX_AI_IMAGE_BYTES || !bytes.length || bytes.toString("base64") !== contentBase64 ||
      !(mediaType === "image/png" && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        || mediaType === "image/jpeg" && bytes.subarray(0, 3).toString("hex") === "ffd8ff")) {
      throw new AiSettingsError("截图须为 PNG 或 JPEG，总计不超过 6 MiB。");
    }
    return { fileName: "reference-" + (index + 1) + (mediaType === "image/png" ? ".png" : ".jpg"), mediaType, contentBase64 };
  });
  if (body.mode !== "ai_one_click" && body.mode !== "manual_review") throw new AiSettingsError("分析方式无效。");
  if (!content && !prompt && !images.length) throw new AiSettingsError("请填写缺陷描述或上传材料。");
  const context: LogAnalysisContext = { submissionSource: body.mode, projectName: project, referenceImages,
    prompt: { content: prompt, targetApplication: project, openedBuild: ["trunk"], sha256: "" } };
  return { context, content, fileName: content ? "sample.log" : "", original: undefined };
}

function resultView(analysis?: LogAnalysisDraft) {
  if (!analysis) return undefined;
  return { title: mask(analysis.title), steps: analysis.steps.map(mask), actual: mask(analysis.actualResult),
    expected: mask(analysis.expectedResult), cause: mask(analysis.suspectedCause), warnings: analysis.warnings.map(mask),
    priority: analysis.pri, assigned: Boolean(analysis.assignedTo), template: analysis.projectTemplateApplied };
}

export class IrisLab {
  constructor(private readonly iris: IrisSettingsService, private readonly ai: Pick<AiService, "generate">,
    private readonly config: AiConfig, private readonly submissions: History) {}

  async history(query: URLSearchParams) {
    const days = Number(query.get("days") ?? 30);
    if (![0, 1, 7, 30, 90].includes(days)) throw new AiSettingsError("查询范围无效。");
    const day = (field: string) => {
      const value = query.get(field);
      if (value === null) return undefined;
      const date = new Date(value + "T00:00:00Z");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || !date.toISOString().startsWith(value)) {
        throw new AiSettingsError("日期须为有效的 YYYY-MM-DD。");
      }
      return date.getTime() - 8 * 3600000;
    };
    const start = day("from"), end = day("to");
    if (start !== undefined && end !== undefined && start > end) throw new AiSettingsError("开始日期不能晚于结束日期。");
    const since = start ?? (end === undefined && days ? Date.now() - days * 86400000 : undefined);
    const rows = await this.submissions.history(since === undefined ? "" : new Date(since).toISOString());
    return summary(end === undefined ? rows : rows.filter(row => Date.parse(row.time) < end + 86400000), query);
  }

  private async original(id: string) {
    const record = await this.submissions.read(id);
    if (!record) throw new AiSettingsError("找不到历史提单。", 404);
    return { ...analysisInput(record), context: analysisContext(record), original: resultView(record.analysis) };
  }

  async run(value: unknown, signal?: AbortSignal) {
    const body = object(value);
    const action = body.action;
    if (typeof action !== "string" || !["preview", "test", "run", "compare"].includes(action)) {
      throw new AiSettingsError("调试操作无效。");
    }
    const id = field(body.id, 128);
    const source = action === "test" ? undefined : id ? await this.original(id) : sample(body);
    const templateId = id || !source ? "" : field(body.templateId, 64);
    const product = templateId || source?.context.templateName || source?.context.ticketTemplate ? undefined : source?.context.prompt?.targetApplication;
    const inputs = action === "compare" ? [undefined, body.draft] : [body.draft];
    const plans = await Promise.all(inputs.map(async draft => {
      const settings = await this.iris.resolve(product, productKeys, draft, true);
      if (!settings) throw new AiSettingsError("无法读取配置。");
      if (body.revision !== settings.revision) throw new AiSettingsError("配置已更新，请核对最新版本。", 409);
      const template = templateId ? settings.ticketTemplates?.find(item => item.id === templateId) : undefined;
      if (templateId && !template) throw new AiSettingsError("找不到独立模板。新增模板请先使用预览，保存后再对比。");
      return { ...settings, template };
    }));
    const results = [];
    for (const settings of plans) {
      const manual = source?.context.submissionSource === "manual_review";
      const profile = manual ? settings.manualProfile : settings.profile;
      const start = Date.now();
      const info = { model: profile.model, protocol: profile.apiStyle };
      const generate = (request: AiTextRequest) => this.ai.generate(request, signal, profile);
      if (!source) {
        try {
          await generate({ input: "请只回复 OK", maxOutputTokens: Math.min(128, this.config.maxOutputTokens) });
          return { ...info, elapsed: Date.now() - start, connected: true };
        } catch (error) { throw new AiSettingsError(classifySubmissionFailure(error, "analysis").message, 502); }
      }
      const analyzer = new AiLogAnalyzer(generate, this.config.maxInputChars, Math.min(2048, this.config.maxOutputTokens),
        undefined, async () => ({ prompt: settings.prompt, instructions: settings.instructions, generate }));
      const { content, fileName } = source;
      const context = settings.template && source.context.prompt
        ? { ...source.context, ticketTemplate: settings.template,
          prompt: { ...source.context.prompt, targetApplication: settings.template.productName } }
        : source.context;
      const prepared = await analyzer.prepare(content, fileName, context).catch((error: unknown) => {
        if (error instanceof InvalidAiLogAnalysis && error.field === "template")
          throw new AiSettingsError("独立模板与材料超过模型输入上限，请缩短提示词。");
        throw error;
      });
      const preview = { ...info, instructions: mask(prepared.request.instructions), input: mask(prepared.request.input),
        images: prepared.request.images?.length ?? 0, template: Boolean(prepared.supplement),
        omitted: Boolean(prepared.projectPrompt && !prepared.supplement) };
      if (action === "preview") {
        results.push(preview);
        continue;
      }
      try {
        const analysis = await analyzer.analyzePrepared(prepared, context, signal);
        results.push({ ...preview, analysis: resultView(analysis), elapsed: Date.now() - start });
      } catch (error) {
        results.push({ ...preview, error: classifySubmissionFailure(error, "analysis").message, elapsed: Date.now() - start });
      }
    }
    return { original: source?.original, results };
  }
}
