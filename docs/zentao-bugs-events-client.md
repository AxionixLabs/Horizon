# 禅道缺陷提交与任务恢复

`POST /submissions` 接收分析资料，`GET /submissions/{submissionId}` 查询同一任务。`queued`、`analyzing`、`creating_bug` 表示尚未结束，HTTP 202 只代表服务端已接收；`analyzed` 沿用现有成功状态，`failed` 沿用现有失败状态。`echo=true` 的分析成功后仍需通过 `POST /submissions/{id}/confirm` 确认建单。

## Iris 一键提单选择项目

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

管理员在 Iris 配置的「服务端默认提示词」分别维护 AI 一键提单和人工分析的系统提示词。人工分析覆盖截图、手机日志和 PC 日志。保存后，下一次调用模型使用对应内容，已经生成的分析结果保持不变。恢复内置提示词仅修改当前模式的草稿，保存后才生效。修改时应保留 JSON 字段和证据要求，服务端仍会校验输出。

客户端可在 `prompt` 的「补充说明」之前单独写入 `安卓开发：张三`、`iOS 开发负责人为李四` 等配置。明确传入的 `assignedTo` 优先。手机平台明确时匹配对应开发人员，Desktop 截图只有唯一候选人时可直接预填。多个候选人无法区分时留空。建单前中文姓名须唯一匹配禅道账号。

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

如果失败原因为缺少禅道指派人（`failure.code=invalid_submission_field` 且 `failure.field=assignedTo`），重试请求还必须补充 `assignedTo`。服务端会保留原尝试并创建新的 `reanalyze` 尝试，重新生成分析结果后回到待确认状态；其他缺失或非法字段仍不可重试。

确认接口继续使用已有 `requestId`、`analysisRevision` 和 `action`，重复确认不会再建单或再次分析。较慢的确认可能返回 202，继续使用原查询接口轮询即可。重试保留原始资料、确认修改和补充说明。

建单前将稳定的任务标记写入禅道正文，同时持久记录“建单可能开始”。若请求超时或进程中断，服务端只读查询所属产品的 BUG 和正文中的精确标记；找到唯一原单后复用该 BUG ID。未找到、分页不完整、无查询权限或存在多个匹配时保留失败，不再次 POST 建单。核实成功不代表原附件已完整上传，响应会提示在原单中检查附件。

核实使用禅道官方的[产品 BUG 列表接口](https://www.zentao.net/book/api/get-products-productid-bugs-2194.html)和逐单详情，按全部状态分页查询，不以标题相似判断重复。

## 持久队列和运维

生产使用 PostgreSQL 的 `zentao_log_submissions`。任务状态、加密执行参数、截止时间、领取租约和全部尝试历史存放在同一行，入队就是一次数据库原子写入，没有“数据库 queued、Redis 入队失败”的分离步骤。队列每秒领取待执行尝试，默认每个 API 进程最多并发两个；多个进程通过版本比较原子领取，执行时再次核对任务、尝试、归属租约和截止时间。心跳每 30 秒续租，租约为 90 秒，超时巡检每 30 秒运行。旧进程的迟到结果必须通过同样的版本和租约校验。

排队中的持久任务可在重启后继续领取；正在执行的任务在超时或租约失效后进入 failed，由调用方显式选择有限重试。分析、通知或建单结果不确定时不自动重放外部操作。

上线前先由数据库管理员执行 [迁移 14](../deploy/sql/zentao-submissions.sql)，应用启动不自动执行 DDL。配置见 [.env.example](../.env.example)：

- `ZENTAO_BUGS_SUBMISSION_KEY`：32 字节 base64 的 AES-256-GCM 密钥。生产 PostgreSQL 模式必填，重启与多副本使用相同值。令牌及补充说明只在执行参数中加密保存，不返回给客户端，也不放进日志。
- `ZENTAO_BUGS_QUEUE_TIMEOUT_MS`：默认 `180000`，排队 3 分钟。
- `ZENTAO_BUGS_EXECUTION_TIMEOUT_MS`：默认 `600000`，一次执行最长 10 分钟。
- `ZENTAO_BUGS_SUBMISSION_DIR`：仅用于导入旧 JSON 快照。导入不覆盖数据库已有记录；旧的排队/分析任务标为可重试失败，缺少建单标记的旧建单任务保留不可重试的 `outcome_unknown`，避免重复建单。

开发和测试可使用内存仓储，重启不保留数据；生产通过 `STORAGE_DRIVER=postgres` 和 `DATABASE_URL` 启用持久恢复。任务处理器在后台启动，不阻塞 HTTP；停机先停止领取和巡检，再结束持有租约的任务，最后关闭数据库。

验证真实 PostgreSQL 竞争行为时，设置专用测试库 `TEST_SUBMISSION_DATABASE_URL`，运行 `npx tsx --test test/integration/zentao-submission-storage.test.ts`。测试创建独立 schema，结束后仅删除本次测试 schema，不向真实禅道建单。
