# 禅道缺陷提交与任务恢复

`POST /submissions` 接收分析资料，`GET /submissions/{submissionId}` 查询同一任务。`queued`、`analyzing`、`creating_bug` 表示尚未结束，HTTP 202 只代表服务端已接收；`analyzed` 沿用现有成功状态，`failed` 沿用现有失败状态。`echo=true` 的分析成功后仍需通过 `POST /submissions/{id}/confirm` 确认建单。

## Iris 独立提单模板

管理员在「Iris 配置 → AI 一键提单 → 独立模板」新增、复制、编辑、停用或删除模板，点击「保存配置」后生效。复制的模板默认停用。可填写禅道产品 ID 和名称，也可用临时禅道令牌读取产品。产品以 ID 为准，实际提交时重新读取该账号可见的产品名称。无需创建 Horizon 项目。同一产品可有多套启用模板，建议为不同平台使用不同名称。平台字段不会参与名称匹配。

管理员通过原有 `GET /api/v1/iris/ai-settings` 和 `PUT /api/v1/iris/ai-settings` 管理 `ticketTemplates`，沿用配置版本检查。旧管理端省略此字段时保留已有独立模板，清空须显式提交空数组。独立模板和提交快照沿用现有 JSON 存储。在线调试可以预览未保存的独立模板，历史记录使用当次独立模板和当前全局系统提示词。

### Iris 本地模板名称匹配

先发布支持 `templateName` 的服务端，再启用新版客户端。Iris 只维护本地模板名和提示词，不查询模板目录或保存服务端 ID。`POST /submissions` 的 JSON 和 multipart 均支持以下字段，截图和手机日志通常省略 `projectName`，PC 日志可同时传入用户选定的项目。

```json
{
  "submissionId": "example-name-001",
  "submissionSource": "manual_review",
  "templateName": "Studio 回归",
  "projectName": "Neewer Studio",
  "prompt": "本地提示词、设备信息和用户补充说明",
  "token": "<当前用户的禅道令牌>",
  "echo": true
}
```

- `ai_one_click` 和 `manual_review` 都可传一个 1 至 80 字符的单行 `templateName`。首尾空白去除后不能为空。大小写、内部空格、品牌前缀和标点须完全一致。不能同时传 `templateId` 或 `previousSubmissionId`。非法输入返回 400。更换名称需更换提交 ID，否则返回 409。
- 只在当前账号可见且已启用的独立模板中查找。恰好一条同名记录时才可使用其产品与配置。若同时指定项目，先按原有规则校验项目，模板绑定的产品必须与所选产品一致。不会按产品或平台从多条同名记录中挑选。
- 无匹配、重名、停用、删除、不可见或产品冲突时仍保留全局指令、本地 `prompt` 和附件，不应用任何服务端业务模板。已有合法项目时沿用所选产品。
- 未选项目且未命中独立模板时，用 `templateName` 匹配当前账号可见的禅道产品全名。仅忽略首尾空白和大小写，保留品牌前缀、标点和内部空格。例如 `Neewer Home AI` 可以匹配 `NEEWER Home AI`，不会误选 `NEEWER Home`。唯一匹配只确定产品，不应用服务端模板。无匹配或有重名时再从 `prompt` 识别，仍无法唯一确定才返回 422。令牌错误、目录故障和无效项目仍返回原错误。
- 查询结果中 `templateName` 为本地名称，`analysis.projectTemplateApplied` 表示是否实际应用。未命中时为 false，不回退到旧项目模板。首次接收即保存命中快照或未命中状态。重试、重新分析、关联人工分析均沿用该结果。关联时只传 `previousSubmissionId` 和本次上下文，省略模板名、模板 ID 和项目名。

### 兼容按 ID 选用模板的客户端

以下查询均通过请求头 `X-Zentao-Token` 传入当前用户的禅道令牌。切换账号后清空选择并重新加载。不得记录令牌或将其放入 URL。

- `GET /api/v1/iris/products` 返回当前用户可见的禅道产品，格式为 `{"items":[{"id":19,"name":"NEEWER Studio"}]}`。
- `GET /api/v1/iris/templates` 只返回对应可见产品的启用模板，不返回提示词正文和默认指派人。缺少或被拒绝的令牌返回 401，目录查询失败返回 502。

```json
{"items":[{"id":"studio-a","name":"灯光控制","productID":19,"productName":"NEEWER Studio","platform":"Android","titlePrefix":"【灯光】","pri":2}]}
```

客户端按名称、平台和产品展示选项，将选中项的 `id` 作为 `templateId` 发送至 `POST /submissions`。支持 JSON 和 multipart，适用于 `ai_one_click` 与 `manual_review`。

```json
{
  "submissionId": "example-001",
  "submissionSource": "manual_review",
  "token": "<当前用户的禅道令牌>",
  "templateId": "studio-a",
  "remark": "切换灯光颜色后控制页仍显示旧颜色。",
  "echo": true
}
```

可用 `prompt` 代替 `remark`，两者只能传一个，有附件时可同时省略。不得同时传入 `projectName`、`productID` 或 `previousSubmissionId`。模板不可见、停用或不存在时返回 400，请刷新目录并重新选择。切换模板需使用新提交 ID。

服务端在首次接收时保存独立模板快照。重试、重新分析、关联原单的人工分析沿用该快照，不叠加旧项目模板。全局模型和系统提示词仍按分析时配置读取。模板超过输入预算时分析失败，错误字段为 `template`。分析成功后可查看 `templateId` 和 `analysis.projectTemplateApplied`。

服务端按模板设置标题前缀和优先级。指派人依次使用确认建单时的 `assignedTo`、提交时的 `assignedTo`、模板默认值。均为空时不从模型猜测，需在建单前指定。确认建单时可通过 `POST /submissions/{id}/confirm` 的 `create_bug` 操作传入新指派人，无需重新分析。

## 兼容旧客户端的项目选择

客户端请求 `GET /api/v1/iris/projects`，通过 `X-Zentao-Token` 请求头传入当前用户的禅道令牌。不要把令牌放入 URL、日志或客户端共享缓存。切换账号时清空选择并重新查询。

```json
{"items":["Neewer Home","Neewer Studio"]}
```

列表按 Horizon 的项目顺序返回。仅包含当前账号可见且与启用项目双向唯一匹配的禅道产品。匹配忽略大小写、标点、空格和可选的 Neewer 前缀。未配置提示词模板的项目也可以选择。空列表返回 HTTP 200 和空数组，缺少或无效令牌返回 401，查询失败返回 502。

下拉框直接展示 `items` 中的名称，将选中的完整名称原样作为字符串字段 `projectName` 随 `POST /submissions` 发送。JSON 和 multipart 表单均支持。

```json
{
  "submissionSource": "ai_one_click",
  "projectName": "Neewer Home",
  "token": "<当前用户的禅道令牌>",
  "prompt": "切换灯光颜色后设备已响应，控制页面仍显示旧颜色。",
  "echo": true
}
```

服务端按完整项目名称精确查询，重新校验项目与产品的对应关系。项目失效、不可见或有歧义时返回 400，客户端应刷新列表并让用户重新选择。切换项目须使用新的 submissionId。一键提单不接受 productID，省略 projectName 时沿用从 prompt 匹配产品的逻辑。

截图、日志及 PC 端的 `manual_review` 可同时传入 `projectName` 和 `prompt`，复用选中项目的生效模板，保留人工分析模型、输出规则和确认流程。指定的产品必须与 productID 或关联原单的产品一致。未传项目名称的人工分析沿用原流程。

新完成的 AI 分析通过 `analysis.projectTemplateApplied` 标明本次请求是否包含项目模板。未命中或输入长度不足时为 false，历史结果可能没有该字段。待确认记录应同时校验 `analysisExpiresAt`，过期后请重新分析。

## 服务端提示词与指派人

首次分析和重新分析共用正文格式规则。模型返回后，服务端保留标题开头的方括号标签，去掉紧随标签或位于标题开头的已知项目名、产品名，保留描述中提到的产品。操作步骤、实际结果和预期结果各自去除行首对应的栏目标题，实际结果保留关联步骤编号。禅道建单时统一添加栏目标题。已保存的分析和用户手动编辑的正文不做回写。

服务端在一键提单和人工分析的系统提示词末尾统一追加 `assignedTo` 输出约束，已保存的自定义提示词和调试草稿同样生效。模型应只返回一个纯姓名或原样的禅道账号，例如从 `android开发李四` 中提取 `李四`。无法唯一确定时返回空字符串。该约束不会改写管理员保存的提示词。

管理员在 Iris 配置的「服务端默认提示词」分别维护 AI 一键提单和人工分析的系统提示词。人工分析覆盖截图、手机日志和 PC 日志。保存后，下一次调用模型使用对应内容，已经生成的分析结果保持不变。恢复内置提示词仅修改当前模式的草稿，保存后才生效。修改时应保留 JSON 字段和证据要求，服务端仍会校验输出。

客户端可在 `prompt` 的「补充说明」之前单独写入 `安卓开发：张三`、`iOS 开发负责人为李四` 等配置。明确传入的 `assignedTo` 优先。手机平台明确时匹配对应开发人员，Desktop 截图只有唯一候选人时可直接预填。多个候选人无法区分时留空。建单前中文姓名须唯一匹配禅道账号。

## Iris 管理员调试与提单记录

在「Iris 配置 → AI 一键提单」中，管理员可以切换配置、在线调试和提单记录。项目模板和系统提示词使用同一配置版本。旧页面保存时若缺少系统提示词，服务端保留已有内容。版本不一致时拒绝写入。

- `POST /api/v1/iris/ai-lab` 的 `preview` 操作只组装请求，`test` 发送一次简短文本请求，`run` 进行一次分析，`compare` 用相同材料依次运行已保存配置和当前草稿。模型调用会计费，不自动重试。草稿无需保存，服务端按当前配置版本检查。支持 UTF-8 日志与最多 4 张 PNG/JPEG 参考图，图片合计不超过 6 MiB。
- 提交历史记录编号时，从原记录读取描述、日志及参考图，按当前规则重新组装。历史分析结果单独显示。调试结果不会改写原记录、创建禅道 BUG 或发送通知。预览文本过滤常见凭据、账号、手机号、邮箱及 IP 等字段，截图没有自动遮挡，请在上传前处理敏感内容。预览脱敏不代表所有发往模型的原始材料都已匿名化。
- `GET /api/v1/iris/submissions` 支持时间范围、分析方式、状态、关键词和页码。统计使用筛选后的全部记录。建单成功率分母仅含有 BUG 编号的成功记录及明确的创建失败记录，待确认、转通知和结果未知等不计入。失败原因统计包含分析、通知和建单各阶段。平均耗时使用有有效时间的记录，从最近一次开始到完成，旧记录缺少开始时间时使用接收时间。

Iris 专用模型密钥可在配置页更新，保存接口的 `apiKey` 字段省略或为空时保留原设置，传入 `null` 恢复部署密钥。查询只返回密钥来源。专用密钥在服务端使用部署环境的提单加密密钥派生独立密钥，加密绑定服务来源后存入已有配置 JSON。轮换提单加密密钥前需安排专用密钥重新配置。仅通过 HTTPS 或受信任的本机通道配置真实密钥。更换服务来源需调整部署配置。服务的全局启用开关继续由部署环境管理。

## 状态和截止时间

响应新增 `serverNow`、`queueDeadlineAt`、开始执行后的 `executionDeadlineAt`，以及 `attemptId` 和 `attempts`。顶层时间描述当前尝试，`receivedAt` 和 `submissionId` 保持原任务的值；历史尝试保留各自的排队、开始、完成、截止时间和失败原因。客户端可以根据服务端时间展示剩余时间，应继续查询最终状态。

```json
{
  "submissionId": "original-submission-id",
  "status": "failed",
  "receivedAt": "2026-11-24T08:00:00.000Z",
  "queueDeadlineAt": "2026-11-24T08:03:00.000Z",
  "serverNow": "2026-11-24T08:03:01.000Z",
  "failure": {
    "stage": "analysis",
    "code": "QUEUE_TIMEOUT",
    "message": "排队超过截止时间，任务已终止",
    "retryable": true
  }
}
```

新增错误码：

| code | 含义 |
|---|---|
| `QUEUE_TIMEOUT` | 未在排队截止时间前开始，已终止 |
| `EXECUTION_TIMEOUT` | 超过本次执行截止时间，已终止 |
| `WORKER_LOST` | 租约到期、工作进程失联或执行被停机中断 |
| `CANCELLED` | 已取消，迟到任务与结果不能再执行或改写状态 |
| `CREATION_OUTCOME_UNKNOWN` | 禅道可能已建单，重试只核实原建单结果 |

原有 AI、输入和上游失败错误码保持兼容。超时与失联不会自动重新请求模型；服务端每 30 秒扫描待处理任务并明确结束，客户端无需自行把长时间排队猜测为成功或失败。

## 重试

仅对 `status=failed` 且 `failure.retryable=true` 的任务调用：

```http
POST /submissions/original-submission-id/retry
Content-Type: application/json

{"requestId":"retry-click-unique-id","token":"<调用方当前禅道令牌>"}
```

一次用户重试动作生成一个 `requestId`，网络重传和重复点击必须复用该 ID。服务端原子地新增执行尝试、保留旧记录，并返回同一 `submissionId`；同一 ID 不重复创建尝试。跨确认/重试操作复用同一 ID 返回 409。每个任务最多允许三次失败恢复，耗尽后 `retryable=false`。重复提交原 `submissionId` 仅查询原结果，不隐式重试；不能通过读取任务触发重新执行。

模型请求失败时，`failure.diagnostics` 可包含上游 HTTP 状态码 `httpStatus`、上游追踪号 `requestId`、供应商错误码 `providerCode` 和网络错误码 `networkCode`。各字段均可缺省，仅记录通过格式校验的追踪号和允许列表中的错误码。HTTP 200 也可能伴随业务错误或无效响应。是否允许重试仍以 `failure.retryable` 为准。上游追踪号不能用作重试请求的幂等键。

如果失败原因为缺少禅道指派人（`failure.code=invalid_submission_field` 且 `failure.field=assignedTo`），重试请求还必须补充 `assignedTo`。服务端会保留原尝试并创建新的 `reanalyze` 尝试，重新生成分析结果后回到待确认状态；其他缺失或非法字段仍不可重试。

确认接口继续使用已有 `requestId`、`analysisRevision` 和 `action`，重复确认不会再建单或再次分析。较慢的确认可能返回 202，继续使用原查询接口轮询即可。重试保留原始资料、确认修改和补充说明。

建单前将稳定的任务标记写入禅道正文，同时持久记录“建单可能开始”。若请求超时或进程中断，服务端只读查询所属产品的 BUG 和正文中的精确标记；找到唯一原单后复用该 BUG ID。未找到、分页不完整、无查询权限或存在多个匹配时保留失败，不再次 POST 建单。核实成功不代表原附件已完整上传，响应会提示在原单中检查附件。

核实使用禅道官方的[产品 BUG 列表接口](https://www.zentao.net/book/api/get-products-productid-bugs-2194.html)和逐单详情，按全部状态分页查询，不以标题相似判断重复。

## 持久队列和运维

生产使用 PostgreSQL 的 `zentao_log_submissions`。任务状态、加密执行参数、截止时间、领取租约和全部尝试历史存放在同一行，入队就是一次数据库原子写入，没有“数据库 queued、Redis 入队失败”的分离步骤。队列每秒领取待执行尝试，默认每个 API 进程最多并发两个；多个进程通过版本比较原子领取，执行时再次核对任务、尝试、归属租约和截止时间。心跳每 30 秒续租，租约为 90 秒，超时巡检每 30 秒运行。旧进程的迟到结果必须通过同样的版本和租约校验。

排队中的持久任务可在重启后继续领取；正在执行的任务在超时或租约失效后进入 failed，由调用方显式选择有限重试。分析、通知或建单结果不确定时不自动重放外部操作。

部署脚本依次执行 [迁移 14](../deploy/sql/zentao-submissions.sql)、[迁移 19](../deploy/sql/zentao-submission-stats.sql) 和 [迁移 20](../deploy/sql/zentao-submission-groups.sql)。手动部署也须按此顺序执行，应用启动不执行 DDL。迁移 19 安装写入触发器，再回填缺失的历史统计，不重放任务。以后任务写入和统计更新在同一事务中完成，删除任务时级联移除统计。

迁移 20 在统计表中按首次接收顺序为已有任务归组，新任务在首次写入时归组。客户端不需要新增字段。归组仅用于统计，不改变提交去重、确认、重试和建单行为。必须有相同上报账号和禅道产品 ID。优先使用明确的 previousSubmissionId；未指定时取同账号、同产品、相同任务内容摘要（含提示词、附件顺序、文件名与内容）、操作系统、模板和前置条件的最近一条记录。仅当上条任务已失败或确认已过期，且新任务在失败或过期后 24 小时内发起时合并。缺少账号、产品、有效时间等证据时分别统计，历史记录仅按可用信息判断。相同材料用于不同问题可能误合并，修改材料后重发可能分开统计。

在筛选范围内，total 按任务计数，independent 按组去重，converted 统计至少成功建单一次的组，conversionRate = converted / independent。restartedAfterFailure 和 restartedAfterExpiry 分别为失败后、过期后新建任务次数。原 ID 重试不新增任务，主动重新分析单列。明细 groupId 为首单编号，restartReason 为 failed 或 expired。

管理员的提单记录和提单统计默认展示近 30 天的全部提单方式。列表从 `zentao_submission_stats` 读取，数据库按筛选条件聚合并按每页 15 条分页。关键词搜索在时间和方式筛选后，对轻量记录进行脱敏匹配。统计表不含附件、原始日志、提示词或执行参数。查看与重分析仍按任务 ID 读取原记录。

配置见 [.env.example](../.env.example)：

- `ZENTAO_BUGS_SUBMISSION_KEY`：32 字节 base64 的 AES-256-GCM 密钥。生产 PostgreSQL 模式必填，重启与多副本使用相同值。令牌及补充说明只在执行参数中加密保存，不返回给客户端，也不放进日志。
- `ZENTAO_BUGS_QUEUE_TIMEOUT_MS`：默认 `180000`，排队 3 分钟。
- `ZENTAO_BUGS_EXECUTION_TIMEOUT_MS`：默认 `600000`，一次执行最长 10 分钟。
- `ZENTAO_BUGS_SUBMISSION_DIR`：仅用于导入旧 JSON 快照。导入不覆盖数据库已有记录；旧的排队/分析任务标为可重试失败，缺少建单标记的旧建单任务保留不可重试的 `outcome_unknown`，避免重复建单。

开发和测试可使用内存仓储，重启不保留数据；生产通过 `STORAGE_DRIVER=postgres` 和 `DATABASE_URL` 启用持久恢复。任务处理器在后台启动，不阻塞 HTTP；停机先停止领取和巡检，再结束持有租约的任务，最后关闭数据库。

验证真实 PostgreSQL 竞争行为时，设置专用测试库 `TEST_SUBMISSION_DATABASE_URL`，运行 `npx tsx --test test/integration/zentao-submission-storage.test.ts`。测试创建独立 schema，结束后仅删除本次测试 schema，不向真实禅道建单。
