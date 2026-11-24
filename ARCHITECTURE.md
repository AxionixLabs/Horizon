# RelayHub 架构

RelayHub 以领域事件连接研发系统、业务模块与通知渠道。当前实现包括 Git/CI 通知、文档发布审核提醒、测试管理平台、禅道 QA 日报和钉钉 AI 表格任务同步。确定性查询、统计、调度和投递均由普通程序执行，不依赖大模型。

另提供默认关闭的 AI 文本生成模块，支持 OpenAI Compatible 的 Responses 与 Chat Completions 两种协议，可按请求选择适配器。QA 日报、Web任务新增/更新和有证据的流水线失败可分别启用 AI 观察或摘要；原始查询、统计、去重和投递由程序处理。

技术栈：Node.js 24+、TypeScript/ESM、原生 HTTP、PostgreSQL、Redis/BullMQ、钉钉机器人。依赖与命令以 [package.json](package.json) 为准，协作规则见 [AGENTS.md](AGENTS.md)。

## 进程与数据流

```mermaid
flowchart LR
    Git[GitHub / GitLab / CI] --> HTTP[HTTP 接入]
    Tests[测试运行上报] --> HTTP
    Docs[文档待审核批次] --> HTTP
    HTTP --> Bus[进程内 EventBus]
    ZenTao[禅道 API] --> QA[QA 日报采集]
    Schedule[Redis 日报调度队列] --> QA
    MCP[钉钉 AI 表格 MCP] --> Sync[Web任务轮询]
    QA --> Bus
    Sync --> Bus
    Sync <--> PG[(PostgreSQL)]
    Bus --> Audit[事件审计 / 测试管理]
    Audit --> PG
    Bus --> Notify[通知规则 / 模板 / 任务]
    Notify --> PG
    Notify --> Queue[Redis 通知队列]
    Queue --> Worker[独立通知 Worker]
    Worker --> PG
    Worker --> DingTalk[钉钉机器人]
```

| 进程/服务                    | 职责                                                                          |
|------------------------------|-------------------------------------------------------------------------------|
| API：`src/index.ts`          | 装配运行时、初始化存储、监听 HTTP；在进程内启动 QA 采集 Worker 和 Web任务轮询 |
| 通知 Worker：`src/worker.ts` | 消费通知队列、调用渠道、记录每次投递结果；不启动业务采集                      |
| PostgreSQL                   | 保存事件、通知任务与投递记录、测试运行、Web任务同步状态、QA 日快照与初始清单 |
| Redis                        | 保存 BullMQ 通知队列、QA 日报采集队列及通知去重键                             |

本地默认使用内存仓储和内联通知队列，可只启动 API。生产 [docker-compose.yml](docker-compose.yml) 启动 `api`、`worker`、`postgres`、`redis` 四个服务，覆盖为 PostgreSQL 存储和 Redis 队列。

## 模块边界与生命周期

| 位置                                             | 职责                                                           |
|--------------------------------------------------|----------------------------------------------------------------|
| [src/application.ts](src/application.ts)         | 选择仓储实现，装配模块                                         |
| [src/core](src/core)                             | `RelayModule`、运行时、能力注册表与 HTTP 路由注册表            |
| [src/ai](src/ai)                                 | AI 配置、统一文本生成服务、Responses / Chat Completions 适配器 |
| [src/agent](src/agent)                           | 外部目标提交、受限通知诊断工具循环、运行持久化和恢复 |
| [src/server.ts](src/server.ts)                   | HTTP 解析、Webhook 分流、调用路由、映射响应                    |
| [src/security](src/security)                     | 登录会话、角色与权限分组、认证仓储和来源鉴权                     |
| [src/events](src/events)                         | `DomainEvent`、标准化、进程内事件总线、事件审计                |
| [src/notifications](src/notifications)           | 规则、模板调用、队列、渠道、任务与失败管理                     |
| [src/storage](src/storage)                       | PostgreSQL 连接、就绪检查                                      |
| [src/testing](src/testing)                       | 测试运行标准化、统计、仓储与底层质量门禁                       |
| [src/release-testing](src/release-testing)       | 测试管理平台、项目集与平台范围、阶段流程和执行证据             |
| [src/test-reports](src/test-reports)             | 发布前测试报告规则集、禅道未解决 BUG 快照、HTML/PDF/DOCX/Markdown 渲染和指纹 |
| [src/publication-review](src/publication-review) | 文档待审核批次校验、定向提醒及审核卡片                         |
| [src/reporting](src/reporting)                   | 禅道查询、QA 日报、日历与定时采集                              |
| [src/zentao-statistics](src/zentao-statistics)     | 每天 17:00 的 App/Web BUG 统计、持久快照和连接器提交            |
| [src/zentao-webhook](src/zentao-webhook)         | 新增 BUG 回调、持久接收、补齐详情、去重和测试机器人通知 |
| [src/task-sync](src/task-sync)                   | MCP 查询、人员解析、任务变化检测与持久待发列表                 |
| [src/weekly-report](src/weekly-report)           | 用户加密连接、工作周查询、AI 周报生成、表格写回与通知事件       |
| [src/integrations](src/integrations)             | 跨业务域共享的钉钉表格 MCP 客户端和工作日历基础设施            |
| [src/dingtalk.ts](src/dingtalk.ts)               | 钉钉签名、Markdown/ActionCard 发送与结果校验                   |

`RelayModule.register(context)` 注册事件订阅、能力和 HTTP 路由，并返回清理函数；`initialize` 负责启动工作。生产装配顺序为 `storage → security → event-history → notifications → ai → pipeline-evidence → management-ui → test-management → release-testing → test-reports → release-artifacts → publication-review → qa-reports → web-task-sync → weekly-reports → zentao-statistics → zentao-webhook`；内存模式省略 `storage` 模块。

运行时按注册顺序初始化，按逆序清理，保证采集停止后再关闭通知和数据库。初始化失败会回滚已经注册的模块；重复初始化共享同一启动 Promise。数据库结构由部署环境预置，应用启动只建立连接并执行就绪检查；日报的 Redis 连接、注册重试、日历预热，以及 Web任务查询都在后台运行，不阻塞 HTTP 监听。HTTP 请求生成并返回受校验的 `x-request-id`，错误日志携带该关联标识。

能力注册表保存名称、描述、`read/action` 属性、JSON Schema 和执行函数，供进程内代码发现与调用。参数校验由具体能力处理函数执行；注册表本身不提供通用 Schema 校验或权限控制。

当前只实现了**出站 MCP 客户端**，用于查询钉钉 AI 表格；共享传输实现位于 [src/integrations/dingtalk-table-mcp.ts](src/integrations/dingtalk-table-mcp.ts)，业务模块只暴露各自允许的读取或写入工具。对外 MCP Server、通用能力调用 API、Cloud Skills、完整发布管理、知识库和工作流编排尚未实现。

周报功能是出站 MCP 客户端的写回例外：写入工具只由周报模块调用，并限制在创建、更新及写入结果查询。它不建立任务表常驻同步；用户配置提交后实时保存，生成周报时才重新读取数据。

### 智能信息化部周报

周报网页位于 `/management#weekly`；旧 `/weekly-reports` 入口以 302 跳转，保留合法的 `connectionId`，不转发其他查询参数。启用平台鉴权后，只有拥有 `weekly-report:read` 的用户组成员可以打开周报，写回和 MCP 修复还需要 `weekly-report:operate`；前端显示锁定态，后端接口返回 401/403。填写姓名、自己的 DingTalk MCP URL、组别和职位；也可以通过 `/weekly-reports?connectionId=<uuid>` 载入已有连接的姓名、组别和职位，页面只调用 `GET /api/v1/weekly-reports/config?connectionId=<uuid>` 返回安全资料，不返回 MCP URL 或其密文。配置提交后立即保存到 PostgreSQL；MCP URL 使用 AES-256-GCM 加密，数据库、日志和响应均不保存明文 URL。配置、预览、写回和 MCP 修复接口校验同源请求，并按来源地址和操作限流；连接 ID、预览运行 ID 继续绑定具体记录。启用周报要求 PostgreSQL 和 Redis，后台通过独立 BullMQ 调度器在每个自然周（周一至周日）的最后一个工作日 **14:00（北京时间，按 2026 法定节假日和调休）**执行 MCP 检查，并在 **16:30**再次检查后自动写回。生产者与 Worker 使用相同的日历重复策略，直接预约下一个执行日期的两个时间点，不创建每日检查任务；遇节假日提前，周六或周日调休则顺延，整周休假跳过。两个原有调度器 ID 原位更新，历史每日任务若延迟到其他日期则跳过，不跨周补写。每个阶段保存独立状态；同一失效周期可分别触发 14:00 修复提醒和 16:30 手动填写提醒。每次阶段检查从数据库逐个读取每个人的加密 MCP URL，初始化 MCP 并读取周报 Base/表元数据，用于验证连接仍可用；失败不会用旧结果伪装成功。

每次生成先通过 `search_bases → get_base → get_tables → query_records` 发现周报与任务 Base。周报候选只保留包含“组别、职位、本周工作内容”字段的根层级格式，从而排除历史文件夹中的旧表；再按最新一期和上一期表名的实际起止日期及内置 2026 工作日历过滤工作日，读取任务管理对应月份分表的数据，避免按系统当前周猜测。任务表的人员引用只通过 `search_entities(PERSON)` 按企业 ID 与用户 ID 精确解析，进度按新接口的 `0~1` 数值处理。当前任务和上一期未完成任务分别调用 `ai.text.generate`，长期事项原样保留；生成条目会按规范化后的本周工作内容去重，重复条目的任一进度未完成时合并结果为“进行中”。再由 AI 根据去重后的工作内容生成不超过 120 字的精简下周计划；没有输入时不生成泛化计划。AI 摘要完成后才保存预览运行记录；写回按“每条工作内容一条记录”处理，第一条为本人根记录，其余记录使用新接口的 `parentRecordId` 创建子记录，重复内容更新已有记录，避免重复追加。

`POST /api/v1/weekly-reports/preview` 只生成并保存预览，`POST /api/v1/weekly-reports/apply` 将冻结预览写回「智能信息化部 周报汇总」。后台 14:00 检查阶段只验证 MCP，16:30 写回阶段再次验证 MCP 后复用同一份本期预览，按连接和起止日期查询运行记录，已写回或无内容的本期不会重复调用 AI；自动检查和写回均要求目标表实际最后一个工作日为当天，旧一期或其他周期的表不能替代本期。写回只保存数据库运行记录，不发布领域事件，也不调用机器人通知。周报配置、运行记录和两个阶段状态由部署环境预置的 PostgreSQL 表持久保存。状态可通过 `GET /api/v1/weekly-reports/status` 查询，`scheduler.nextCheckAt` 和 `scheduler.nextWritebackAt` 返回按日历计算的下次执行时间（UTC ISO 时间）；日历不足以确定下个执行日期时报告 `degraded`，不猜测未覆盖年份。服务仅在本周最后一个工作日到达对应时间后补查当天阶段，按日期和阶段使用稳定补查 ID。显式指定的预览运行不存在时拒绝写回，不自动生成另一份预览。

配置 `WEEKLY_REPORT_NOTIFY_WEBHOOK_URL` 和 `DINGTALK_CONTACT_MCP_URL` 后，MCP 连接检测到传输层失效时会通过通讯录 MCP 按周报姓名精确查询唯一 `userId`，再经统一通知规则、持久任务和队列 Worker 向连接器发送 `eventType=weekreport` 的结构化提醒。14:00 失效提醒引导用户在 16:30 前修复，16:30 仍失效时提醒本期需手动填写；同一失效周期两个阶段分别去重，连接恢复后重新开启周期。用户查询不到、重名或通讯录不可用时不发送，通讯录或连接器失败会由通知队列重试。通知只包含姓名、用户 ID、连接 ID 和修复入口所需的状态，不包含 MCP URL 或访问密钥。
`POST /api/v1/weekly-reports/mcp-repair/start` 通过普通 HTTP 生成 5 分钟有效的钉钉登录二维码，未填写个人资料时也可以调用；`POST /api/v1/weekly-reports/mcp-repair/poll` 轮询扫码结果。扫码成功后服务端读取固定实例详情中的 `mcpURL` 并先初始化 MCP 验证；如果已有连接则加密更新该连接，否则只将已验证的 MCP URL 回填到当前页面，用户补充个人资料后保存即可。登录响应带有 `nick` 时同时回填姓名；当前纯网页 OAuth 会话不提供可验证的部门、组别和职位，后两项仍由用户选择，不能从组织 ID 猜测。不发送钉钉单聊通知。

### 钉钉 MCP 地址获取

可选模块 `dingtalk-mcp-session` 通过钉钉登录会话按需读取固定实例详情的 `mcpURL`，不调用模型，也不操作表格。`DINGTALK_MCP_SESSION_ENABLED` 默认关闭；启用要求独立的 `DINGTALK_MCP_SESSION_KEY`（32 字节 base64）及实例 ID，默认实例为 `5217696`。周报模块启用时还可使用 `DINGTALK_MCP_OAUTH_CLIENT_ID`（默认当前客户端）通过纯 HTTP 二维码登录修复用户连接。模块不会启动独立轮询；只有调用管理接口或用户在周报页发起修复时才读取上游地址。

首次运行 `npm run dingtalk:mcp:login`，在本机 Chrome 中扫码并选择组织。命令验证真实详情接口后，仅将该域可用 Cookie 以 AES-256-GCM 加密并绑定实例 ID 保存，不输出 URL、Cookie 或密钥。可用 `DINGTALK_MCP_BROWSER_PATH` 指定浏览器；常驻 API 只使用普通 HTTP，无需安装浏览器。此详情接口来自当前页面实测，并非承诺兼容的公开 OpenAPI，返回结构变化时会停止提供地址。登录态过期需再次执行扫码命令，不能保证永久免扫码。

`DINGTALK_MCP_SESSION_DIR` 本地默认为被忽略的 `.artifacts/dingtalk-mcp`，Compose 固定为 `/app/data/dingtalk-mcp` 并通过独立卷持久化。服务器需配置相同加密密钥，由部署管理员将本机生成的 `session-<instanceId>.enc` 导入该卷并限制访问；部署脚本不会上传本地会话文件，但会按发布规则同步本地 `.env`。每个服务实例使用自己的会话目录，不提供跨实例会话写入协调。

除随 RelayHub 主 API 装配外，也可通过 `npm run dingtalk:mcp:serve` 独立启动，只加载此模块、会话配置与管理员令牌。独立监听使用 `DINGTALK_MCP_HOST=127.0.0.1`、`DINGTALK_MCP_PORT=8001`，不启动通知、AI、数据库或其他业务模块。构建后可用 `node --env-file-if-exists=.env dist/dingtalk-mcp/standalone.js` 运行；`/health` 及 `/api/v1/runtime` 可检查进程与模块。

以下接口均需管理员登录会话，响应禁止缓存。独立运行时通过 `DATABASE_URL` 使用同一账号数据库：

| 接口 | 行为 |
|------|------|
| `GET /api/v1/integrations/dingtalk-mcp/status` | 只读取本地状态与检查时间，不请求上游、不返回凭据 |
| `GET /api/v1/integrations/dingtalk-mcp/endpoint` | 实时读取并校验实例、启用状态、有效期及网关地址，返回 `instanceId/name/url/checkedAt` |
| `POST /api/v1/integrations/dingtalk-mcp/refresh` | 刷新后仅返回状态，不返回完整地址 |

并发刷新合并为同一次请求。登录失效或缺少会话返回 `409 login_required`，其他故障返回受控 `503`；不返回上游错误、重定向地址或 Cookie，不用历史地址掩盖刷新失败。模块停机先取消并等待查询，再注销接口。现有 Web任务的 `.env` 地址及个人周报连接继续按各自配置使用，此模块不自动替换它们。

## 事件与投递语义

`DomainEvent` 包含 `id`、`type`、`source`、`occurredAt`、`dedupKey`、`payload`，可附带仓库、分支、操作者和提交信息。类型定义见 [src/events/types.ts](src/events/types.ts)。

`EventBus` 在进程内并行等待匹配类型和通配订阅者。它不是持久消息队列：事件落库与通知入队属于不同订阅者，不构成跨数据库/Redis 的原子事务。业务生产者需要自己的恢复策略；Web任务持久保存待发事件，QA 日报先持久保存完整快照，再冻结通知事件到 PostgreSQL 和 BullMQ 作业后发布。

通知流程为 `规则匹配 → 冻结消息与链接用途 → 保存任务 → 入队 → 渠道渲染 → Worker 投递 → 保存回执与投递结果`。任务 ID 由规则、渠道和事件业务去重键生成，重复入口事件复用同一任务；历史 UUID 任务按相同业务身份复用，保留原始消息。Redis 入队有界等待，超时仍由持久任务恢复器补偿。生产 Webhook 的 `202` 表示入队受理，最终结果须查看任务明细；被忽略的事件不能作为通知成功。

| 事件                 | 来源/场景                    | 渠道                                   | @所有人 | 默认队列去重窗口 |
|----------------------|------------------------------|----------------------------------------|---------|------------------|
| `push`               | GitHub/GitLab Push           | `dingtalk`（AstraQA）                  | 否      | 5 分钟           |
| `pipeline`           | GitLab 流水线失败            | `dingtalk`（AstraQA）                  | 否      | 5 分钟           |
| `release`            | NEEWER 正式发布成功          | `dingtalk`（AstraQA）                  | 否      | 24 小时          |
| `publication_review` | 文档修改/移除待审核（`api`） | `dingtalk`（AstraQA），不 @ 个人 | 否      | 30 天            |
| `qa_digest`          | 禅道 QA 日报                 | `dingtalk-astra-qa-app`（AstraQA App） | 是      | 24 小时          |
| `qa_web_digest`      | 禅道 Web QA 日报             | `dingtalk-astra-qa-web`（AstraQA Web） | 否      | 24 小时          |
| `web_tasks`          | Web任务新增/变更             | `dingtalk-astra-qa-web`（AstraQA Web） | 否      | 30 天            |
| `weekly_report`      | 智能信息化部周报写回             | 写回不发送                         | 否      | 7 天             |
| `weekly_report_mcp_failure` | 周报 MCP 失效提醒          | `dingtalk-weekly-report-connector`（可选） | 否 | 失效周期 |

`test_run` 进入测试管理和事件审计，默认没有通知规则；`pull_request` 目前只在事件类型中预留。各业务目录的 `notification-rules.ts` 定义规则，由 [src/notification-assembly.ts](src/notification-assembly.ts) 组合；[src/notifications/defaults.ts](src/notifications/defaults.ts) 只装配渠道与队列。通知基础设施不导入业务模板。

通知默认最多尝试 5 次，以 1 秒为起点指数退避，Worker 并发为 5。BullMQ 完成任务按 1 天/最多 1,000 条清理，失败任务按 7 天/最多 5,000 条清理；这些队列保留策略不等同于 PostgreSQL 审计数据保留策略。内联模式的去重只存在于当前进程内存中。

通知任务表同时作为持久待发入口。生产 API 每 `NOTIFICATION_RECOVERY_INTERVAL_MS`（默认 30 秒）扫描超过观察间隔且至少 30 秒未更新的 `pending`、`enqueue_failed`、`queued`、`retrying`、`processing`，核对 Redis 作业：缺失则重新入队，运行中保持原任务，有最终回执则恢复记账，耗尽重试则进入人工处理。恢复不重新采集或调用 AI。HTTP 队列状态附带 `recovery`，停机先等待恢复器结束再关闭队列。

任务最终状态 `sent/skipped/cancelled` 不被晚到的入队结果或错误覆盖；`processing/retrying` 也不因入队确认倒退。Worker 投递前检查最终状态。收到渠道成功响应后，先将回执保存进 Redis 作业，再写 PostgreSQL；数据库写回失败后复用回执，Redis 回执保存失败时尝试先写数据库。外部接收成功但响应丢失，或回执未能保存到任一存储时，重试仍可能重复发送，不能承诺外部 exactly-once。

失败列表与批量重试同时覆盖 `failed` 和 `enqueue_failed`；手动重试复用冻结内容，队列作业被清理后可重建。指标分别统计 `pending/queued/processing/sent/failed/cancelled/skipped`；`expired`、`duplicates` 是 `skipped` 的原因子集，不能再次加进总数。过期通知由 `NotificationCenter` 跳过。

## 持久化与并发

| PostgreSQL 表             | 数据与约束                                                        |
|---------------------------|-------------------------------------------------------------------|
| 数据库结构                | 由部署环境一次性预置；应用启动不创建表、不运行迁移                         |
| `domain_events`           | 领域事件，`dedup_key` 唯一；重复事件不会重复存档                  |
| `notification_tasks`      | 消息、渠道、队列作业 ID、任务状态与尝试次数                       |
| `notification_deliveries` | 每次投递的结果、错误与时间                                        |
| `test_runs`               | 测试运行，以 `source + project + external_id` 唯一                |
| `web_task_sync_state`     | 每个源表的字段指纹、初始化时间、扫描时间、待发布事件              |
| `pipeline_evidence_state` | 每条流水线的 Job 证据、待处理事件、冻结摘要与完成标记 |
| `relay_leases`             | Web任务、QA、流水线和其他后台操作的短期租约，避免长时间占用数据库连接 |
| `release_testing_projects` | 测试项目集及负责人、关联平台范围                         |
| `release_testing_candidates` | 测试任务、主责/支撑/研发人员、优先级、计划日期、阶段状态、阻塞项和覆盖摘要 |
| `release_testing_evidence` | 阶段证据索引、来源和登记时间                                  |
| `release_testing_attachments` | 测试任务提测单附件的文件元数据与二进制内容                  |
| `test_report_rule_sets` | 版本化的项目报告规则、版本内容、回归范围和兼容性基线；由部署运维一次性创建 |
| `test_report_runs` | 冻结后的测试报告模型、禅道 BUG 快照、指纹和生成状态；由部署运维一次性创建 |

通知任务、周报连接、租约、MCP 状态和测试报告表均由部署运维在服务器数据库一次性预置。任务状态与投递记录通过同一 SQL 语句原子写入；应用源码不再包含建表语句、迁移编号或启动时的结构变更。

Web任务、QA 和流水线后台任务使用 `relay_leases` 短期租约协调多实例；租约只保护状态领取和提交，MCP、禅道、AI 及通知等外部 I/O 不再持有固定数据库连接。租约过期后可由下一轮恢复。

存储模块每天清理超过 180 天的终态通知任务及投递记录、超过 365 天的领域事件、周报运行记录和禅道统计记录，并清理过期租约；QA 日快照仍按既定 90 天策略保留，初始基线长期保留。

Compose 使用 `postgres_data` 保存数据库，`./redis/data` 保存 Redis AOF，`calendar_data` 保存日历缓存。Redis 按秒刷盘。当前内网宿主机的旧内核需要 PostgreSQL 容器设置 `seccomp=unconfined`；该服务不发布宿主机端口。

## 业务流程

### AI 接入层与协议切换

```mermaid
flowchart LR
    Business[QA 日报 / Web任务摘要] --> Capability[ai.text.generate]
    Capability --> Service[AiService 校验 / 限流 / 取消]
    Service --> Responses[ResponsesAdapter]
    Service --> Chat[ChatCompletionsAdapter]
    Responses --> ResponsesAPI[POST /responses]
    Chat --> ChatAPI[POST /chat/completions]
```

`AiService` 通过 `AiTextAdapter` 接口选择适配器；传输、请求字段映射和上游响应校验位于 `src/ai/adapters/`。两种协议共用配置的服务地址、模型和密钥，使用 Node.js 原生 `fetch`，不引入模型 SDK。`src/core` 不依赖 AI 模块。

启用需要 `AI_ENABLED=true` 和 `AI_API_KEY`。只填写密钥不会启用；状态查询和普通预览不发起模型请求。通用生成仅提供进程内能力 `ai.text.generate`，无直接 HTTP 路由；业务 AI 预览另有显式 POST 入口。`GET /api/v1/ai/status` 仅展示配置是否齐备、是否接受请求、默认/可用协议、模型、并发数和限制；不包含密钥、服务 URL 或提示词，也不代表已探测上游连通性。

默认协议由 `AI_API_STYLE=responses` 或 `chat-completions` 决定，修改 `.env` 后重启 API 生效。每次调用也可用 `apiStyle` 临时选择协议，立即生效，不修改全局默认值或其他进行中的请求：

```typescript
// application 已通过 createDefaultRelayApplication(config) 装配，且 AI 已启用。
const result = await application.capabilities.invoke("ai.text.generate", {
  input: "请将以下内容整理为摘要：……",
  instructions: "保留原文事实，使用中文简要回答。",
  apiStyle: "chat-completions", // 改为 responses，或省略以使用默认值。
  maxOutputTokens: 512,
});
```

统一返回 `{ id, model, apiStyle, text, usage? }`，`usage` 包含 `inputTokens/outputTokens/totalTokens`；缺失用量不伪造为零。输入仅接受 `input`、`instructions`、`apiStyle`、`maxOutputTokens`，不允许业务请求覆盖地址、密钥、模型或透传任意上游参数。

| 统一字段/行为  | Responses                         | Chat Completions                  |
|----------------|-----------------------------------|-----------------------------------|
| 用户输入与指令 | `input`、`instructions`           | `messages` 中的 user、system 消息 |
| 最大输出       | `max_output_tokens`               | `max_completion_tokens`           |
| 推理强度       | `reasoning.effort`                | `reasoning_effort`                |
| 完成判定       | `status=completed`                | `finish_reason=stop`              |
| 文本提取       | `output` 中的 message/output_text | `choices[0].message.content`      |

两种协议均固定 `stream=false`、`store=false`，不返回思考内容；拒绝、截断、无文本、异常工具输出均以受控 `AiError` 失败，不当作完整回答。上游 HTTP 状态码可供调用方判断错误，但不暴露原始错误、响应正文或网络错误原因；不自动重试或跨协议回退，避免重复生成和额外计费。请求禁止跟随重定向，响应体上限为 4 MiB。

默认每次最多 32,000 字符（输入与指令合计，按 JavaScript 字符串长度）、2,048 个输出 Token、30 秒超时，同进程最多 2 个请求，两种协议共享限额。单次输出上限可降低至 16 Token，不能超过配置值；推理 Token 的计算和可用强度依模型/供应商而定。并发达到上限直接返回 `busy`，不建立等待队列；限额不跨实例共享。直接使用 `AiService.generate(input, signal)` 的代码可主动取消，模块停机会中止并等待进行中的请求，再释放下游模块。

扩展新供应商时实现 `AiTextAdapter` 并在 AI 模块装配；业务模块组织输入并调用统一能力。能力调用可通过第三个参数 `{ signal }` 传递取消信号。通用生成本身不发布事件、不保存会话；业务摘要作为已有事件的可选 `aiSummary` 字段进入审计和通知队列。Agent 模块在其上实现经校验的 JSON 步骤循环；供应商原生工具调用、原生结构化输出、通用多轮会话、流式生成、MCP 工具映射和费用报表尚未实现。

### 外部目标驱动 Agent：通知诊断

`src/agent` 是默认关闭的独立 `RelayModule`，在所有业务模块之后装配并优先停机。启用要求 `AGENT_ENABLED=true`、PostgreSQL 和可用的 AI 配置；生产入口不允许以内存存储启用。内存仓储用于单元测试。API 进程通过数据库租约执行后台任务，不依赖通知 Worker，也不阻塞 HTTP 启动。

调用方在 `AGENT_CLIENTS_JSON` 中分别配置 `id`、至少 32 字符的独立 `token`、明确的 `channels` 和 `repositories` 数组。仓库按事件原始 `repository` 精确匹配；显式 `"*"` 才允许所有仓库以及没有仓库字段的事件。所有 Agent 接口在解析正文前验证 Bearer 令牌；管理员令牌不自动获得 Agent 权限。调用方只能读取或取消自己的运行，配置范围变更后旧范围运行不再可读或继续执行。

| 接口 | 行为 |
|---|---|
| `POST /api/v1/agent/runs` | 提交 `{ "goal": "排查通知失败原因", "context": { "notificationTaskId": "..." } }`；`context` 可省略。要求 `Idempotency-Key`，首次返回 `202` 和运行记录 |
| `GET /api/v1/agent/runs/<runId>` | 读取状态、步骤、证据、用量和最终结果；不调用模型 |
| `POST /api/v1/agent/runs/<runId>/cancel` | 持久取消排队或执行中的任务，已完成状态保持不变 |

同一调用方和幂等键的相同请求返回原运行及 `200`，目标、上下文或范围不一致返回 `409`。全局待处理容量满返回 `429`，无效输入返回 `400`，不属于调用方的运行返回 `404`。令牌与原始幂等键不存入运行记录，存储故障仅返回受控错误。

模型通过 `ai.text.generate` 返回一个工具调用或最终回答的 JSON 对象，代码严格校验后执行。首版仅开放 `notification_failures` 和 `notification_task`，分别映射已有失败列表与任务详情能力；失败列表最多 20 条，任务最多返回十次投递记录。工具输出只包含标识、渠道、仓库、状态、次数、时间和错误分类，省略消息正文、附件、原始 payload、原始错误及凭据 URL。列表是经过权限过滤的有限样本，不能据此宣称全面扫描或证明技术根因。不会向模型暴露整个能力注册表、Shell、浏览器或任意 HTTP 请求工具。

最终回答必须引用已成功执行的工具步骤；这能检查证据引用有效性，不能证明模型解释在语义上完全正确。返回的 `kind=notification_diagnosis`、`performedActions=[]` 明确表明首版只做诊断。`succeeded` 表示分析完成，`incomplete` 表示证据不足或目标超出工具范围；均不等于通知已送达。`queued`、`processing`、`retrying` 必须继续与实际 `sent` 投递记录区分。通知重试、写操作审批和最终投递验证闭环为后续迭代范围，当前未实现。

默认上限为 6 轮、从提交起 120 秒、每进程 2 个并发运行、全局 20 个排队或执行中运行、每轮 1024 输出 Token；分别由 `AGENT_MAX_ROUNDS`、`AGENT_MAX_DURATION_MS`、`AGENT_MAX_CONCURRENT_RUNS`、`AGENT_MAX_PENDING_RUNS`、`AGENT_MAX_OUTPUT_TOKENS` 配置。每轮仍受统一 AI 的输入长度、超时和并发限制，输出上限不得超过 `AI_MAX_OUTPUT_TOKENS`。供应商未返回用量或模型调用结果未知时标记 `usage.incomplete=true`；不会推算精确费用。

`agent_runs` 由部署环境预置。提交去重与容量检查使用短事务；后台通过有期限的独占领取和续约协调多实例，外部调用不持有数据库连接。每次模型调用前保存 `model_pending`，返回后先保存决策再执行工具。恢复复用已完成步骤，可重放未完成的只读工具；结果未知的模型调用以 `model_interrupted` 失败，不自动再次计费。取消、失去租约或终态后，旧执行者不能写回覆盖记录。停机中断进行中的请求；终态运行与幂等记录保留 180 天，超过保留期同一键视为新请求。

专用数据库集成测试使用 `RELAYHUB_TEST_AGENT_DATABASE_URL`，运行 `npx tsx --test test/integration/agent-storage.test.ts`。测试在独立临时 schema 内验证并发去重、领取、租约过期恢复和取消，结束后仅清理该 schema；无需真实模型或通知渠道。

### QA/Web 通知的 AI 摘要

分别设置 `AI_QA_DIGEST_ENABLED=true`、`AI_WEB_TASKS_ENABLED=true`，并启用 AI 总开关。两类摘要使用当前默认协议。普通程序先完成数据采集与人员解析，再生成摘要；模型不执行 MCP、不修改原始事实或决定接收人。QA 日报最多三条程序选定的重点，AI 只逐条改写 BUG，必须对每个输入引用返回一条摘要，不能返回产品引用或删减重点；摘要无效或缺失时逐条回退到原始标题。每条最多 30 个字符，只写设备或模块、必要触发条件和故障现象，保留必要的平台、条件和否定词，省略风险延伸、影响分析与建议。Web每批最多五条，每条最多 180 字符。Web每条任务有摘要时替代「内容」，没有匹配摘要时显示原文，人员、所属系统、状态和变更字段仍分行展示。原始需求与重点缺陷、完整生成摘要仍保存在事件中。

业务投影见 [src/reporting/insights.ts](src/reporting/insights.ts) 和 [src/task-sync/insights.ts](src/task-sync/insights.ts)。QA 输入为程序选定的最多三条重点 Bug、变化标签和程序核验的昨日净变化，不传产品引用、员工姓名、内网链接或 Token。AI 不能选择或删减重点；没有有效昨日快照时禁止描述趋势，有对比时也不能把净减少当作修复量。Web输入为任务当前名称、系统、状态、需求和变更字段，不传人员身份及 MCP 地址；每条需求最多 1,500 字符并标记是否截断，模型没有需求旧值。

[AiSummaryGenerator](src/ai/summary.ts) 要求文本回复为 JSON，校验条数、长度、引用标识和重复引用，拒绝模型生成的 URL。QA 额外要求返回全部程序选定的 BUG 引用，缺少任一引用则整批回退到原始重点；程序保留对应人员、优先级、创建时间与链接。Web摘要直接放在对应任务内，对 Markdown 与 @ 字符转义。两类提示词要求概括具体问题或需求，避免重复计数与已展示元信息，不附加无证据的建议。提示词版本为 `qaDigest-v6`、`webTasks-v2`。引用校验不能证明分析语义完全正确，AI 文字不用于自动更改优先级或质量门禁。

默认每次摘要限时 8 秒（`AI_SUMMARY_TIMEOUT_MS`），输出最多 768 Token，且不超过通用 AI 上限；超时、繁忙、拒绝、上游故障或无效结果记录 `status=unavailable` 和受控原因，照常使用原模板。成功记录条目、模型、协议、用量、生成时间和提示词版本。QA 摘要随冻结事件持久保存到 PostgreSQL，再写入 BullMQ；Web摘要随待发事件写入 PostgreSQL。后续入队失败、重启及 Worker 重试复用已保存内容，不重新生成。外部模型调用与持久化不是原子操作，结果写入前进程崩溃仍可能再次生成。

首次 Web扫描只建立基线，不生成摘要；后续只处理新增/变更批次。QA 数据采集失败只发送原失败提示，不要求 AI 解释；AI 生成时间也计入当天发送窗口。渠道、@所有人、去重键和过期跳过规则保持原有定义。

普通 `GET .../preview` 和对应 `read` 能力只查询、渲染原模板。`POST .../preview-ai` 和对应 `action` 能力显式尝试 AI 摘要，可产生费用；不发送、不入队、不写基线或待发结果，反复预览可能再次调用模型。业务状态返回 `aiSummaryEnabled`；生成失败原因可从 AI 预览或已保存事件/任务的 `aiSummary` 查看。

协议参考：[OpenAI Chat API](https://developers.openai.com/api/reference/cli/resources/chat)、[阿里云 Responses](https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-responses)、[阿里云 Chat Completions](https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions)。

### 文档发布审核提醒

自动审核通过时，审核人统一显示为 **AstraQA**；人工审核显示实际管理员。

审核卡片使用固定简版模板，字数由渲染代码强制限制，并按 Unicode 字符统计。待审正文最多 300 字、9 个非空行：标题、等待管理员确认、非零变更数量、一条变更概况（最多 80 字）、至多两条待确认事项（每条最多 40 字）和下一步，不 @个人。旧版长摘要提取开头概况及明确标记的人工确认原因；没有明确原因时引导核对管理页，不猜测失败原因。结果正文最多 180 字、7 个非空行，展示审核结果、审核人、数量、拒绝原因（如有）与发布状态，不重复 AI 摘要或已过时的待确认事项。输入中的链接、换行及 Markdown 不能扩展卡片结构，按钮继续独立跳转。完整输入摘要保留在原审核记录与事件中，通知渲染不修改原数据。

文档服务通过 `POST /api/v1/publication-reviews` 上报待审核批次和审核结果。输入包含仓库、32 位审核 ID、固定快照 ID、发生时间、修改/移除/新增数量、最多五项摘要和携带同一审核 ID 的 `/<组>/admin/?review=...` 链接，兼容旧 `/admin/` 入口。可选 `group=web|app|ai` 必须与链接路径一致，旧调用可由路径识别项目。`status` 支持 `pending`、`approved`、`rejected`，结果必须包含 `actor`，拒绝必须包含 `reason`；至少包含一项变更，支持纯新增审批。待审卡片中可选 `aiSummary` 替代文件名摘要，`reviewMode=ai|human` 区分审批方式；AI 同意不允许包含移除。契约见 [src/publication-review/event.ts](src/publication-review/event.ts)。

Web 沿用审核令牌与仓库范围配置；App/AI 使用各自的 `DELIVERY_TOKEN` 和 `DELIVERY_REPOSITORY` 启用通知接入。三组审核通知均不 @个人，通知复用 AstraQA 主机器人及现有队列，待审核、同意、拒绝均只生成一张 ActionCard。待审摘要下方使用“查看并确认”单按钮跳转；升级后保留原提醒规则 ID，复用既有去重记录。同意或拒绝结果展示审核人，拒绝时展示原因，并提供“查看发布管理”按钮。单按钮和多按钮均使用 `btns` 独立跳转，统一发送层不生成 `singleTitle` / `singleURL`，正文不绑定整卡链接，便于阅读和复制；不会切换到 App 机器人或 @所有人。

电脑端审核卡片（待审、待审更新、通过及拒绝）进入钉钉工作台大页面，App/Web 日报使用 1400 × 800 独立窗口，正文随窗口宽度伸缩，窄屏表格在容器内横向滚动，发布成功及流水线失败使用系统默认浏览器，Web 任务表进入工作台并保留子表参数。ActionCard 按钮通过 `open_platform_link` 分别提供电脑端和手机端目标；手机端均打开原始链接的完整页面，不携带桌面窗口参数。说明中心按钮直达首页，无浏览器中转页。正文 BUG 链接继续在电脑默认浏览器打开。协议仅由渠道渲染器生成，持久化消息保留原 URL 与 `openIn` 用途；已发送的历史卡片不会被改写。参考[钉钉协议示例](https://docs.aliwork.com/docs/yida_subject/_3/nd52murgz78n9wwd)。

原稿服务在内容稳定 300 秒后才调用 AI 和发送待审提醒；后续更新同时要求距上次实际送达至少 600 秒，窗口在文档服务器配置并持久保存。快照仍按原有 60 秒生成；文件时间变化但内容相同不创建新审核批次。首条提醒对比线上版本，更新卡片标题为「待审更新」，通过可选 `update` 字段传入上次送达的审核 ID、本轮新增/修改/移除数量及最多两项举例；数量由文件摘要和目录清单比较产生，不由 AI 推断。卡片展示待发布总量及本轮差异，不重复整批 AI 摘要，仍限制 300 字。审核结果不等待合并窗口。

`POST /api/v1/publication-reviews/delivery` 复用独立审核令牌及仓库范围，接收 `repository`、`requestId`、可选布尔 `cancel`，仅查询或取消该批次的待审提醒，不操作结果通知。返回持久任务状态及成功时的 `sentAt`；查询兼容旧 UUID 任务。取消前核对 Redis 成功回执，已有回执先恢复记账；运行中任务保持运行。原稿服务仅在核实 `sent` 后推进 `review_last_sent`，状态不可用时暂停新提醒，确定新版本或审核结束后尝试取消旧提醒。发送与记账并非跨系统原子事务，不能承诺外部严格只发送一次。

文档服务器的 `control/reviews/` 保留最近 200 份审核及文件摘要清单，并保护当前审核、最近送达及待核实通知记录；正文快照回收后仍可重建文件差异。缺少历史清单时不猜测差异，使用完整待审卡片。投递状态接口在通用 AI 关闭时仍可使用。Web 兼容 `PUBLICATION_REVIEW_AI_TOKEN`，App/AI 分别使用独立的 `PUBLICATION_REVIEW_APP_DELIVERY_TOKEN`、`PUBLICATION_REVIEW_AI_DELIVERY_TOKEN`；令牌仅能查询或取消各自仓库范围的待审提醒，不能调用模型审批接口。

仓库、审核 ID 和决定状态共同决定稳定的事件 ID 和去重键，客户端超时重试仍对应同一事件。待审核去重键沿用旧格式，结果追加决定状态，避免结果被之前的提醒去重。原稿服务持久保存受理收据及待发决定，未受理时自动重试，原稿变化或已发布不会丢失待发结果；受理后由通知 Worker 完成投递。`202/queued` 不代表已送达，最终失败需在通知中心查询任务并重试。

链接只打开文档管理页，登录及最终审批由文档服务处理；旧链接展示最新批次并明确提示重新核对，提交旧审核 ID 仍被拒绝。同意和拒绝保留二次确认弹窗，无需重复输入密码；修改密码仍验证当前密码。RelayHub 不持有文档管理员密码或直接发布内容。`POST /api/v1/publication-reviews/preview` 只渲染一条消息，不发布事件、不入队、不发送。

`POST /api/v1/publication-reviews/assess` 是独立的 AI 审核接口，需要 `Authorization: Bearer <PUBLICATION_REVIEW_AI_TOKEN>`，令牌至少 32 字符，且请求仓库必须匹配 `PUBLICATION_REVIEW_AI_REPOSITORY`；仍需启用审核模块和通用 AI。Web 沿用上述配置；App/AI 分别使用 `PUBLICATION_REVIEW_APP_ASSESSMENT_TOKEN`、`PUBLICATION_REVIEW_AI_ASSESSMENT_TOKEN`，仓库绑定各自的 `DELIVERY_REPOSITORY`。审核令牌与投递令牌必须不同，也不能与其他组复用；投递令牌不能调用模型，App/AI 审核令牌不能查询或取消通知。状态接口逐组展示审核是否已配置及是否启用，不请求模型。三组原稿服务均设置 `ai_review_enabled=true`、`ai_review_url` 和对应 `ai_review_token`，新增也先取得 AI 摘要，失败保留人工关卡。原稿服务提交审核 ID、目标/基线快照、指纹、完整变更数量及正文差异。请求最多 50 项、序列化后 28000 字符，证据不完整必须声明 `incomplete=true`。接口通过 `ai.text.generate` 使用当前 Responses/Chat Completions 配置，返回绑定原版本的 `approved|manual`、摘要、模型和提示词版本 `publicationReview-v2`，不发送通知、不执行模型工具。摘要要求“变更：一句概括”，需要人工确认时附“待确认：原因一；原因二”；渲染层仍独立执行长度限制，兼容旧的长摘要，接口字段及调用方契约保持兼容。

发布审批采用宽松规则：AI 正常返回有效摘要后，非删除批次由代码统一返回 `approved`，模型的质量建议不拦截发布。正文截断、抽样、截图未识别、系统报错说明、空列表、未验证业务步骤和排版问题均可发布；摘要只说明可见内容，不宣称已完成业务验证。含文件或目录移除时仍由代码强制返回 `manual`，包含抽样范围之外的移除。失败返回受控 503，不泄露上游错误。原稿服务持久标记每批调用，成功后再次核对当前原稿；非删除且摘要有效即自动触发原有构建，审核人仍为 AstraQA。调用失败、无效输出、快照损坏或调用中断均沿用人审，不自动重试模型。仍在待审的非删除批次若已有绑定同一快照的成功摘要，可直接按宽松策略批准，记录 `approvalPolicy=non-deletion-v1` 及此前决定；已被管理员拒绝或 AI 调用失败的批次不改判，启用 AI 审批模式后仍保留同一目标/基线下原有拒绝批次及 ID；原稿变化后才重新审核。摘要已保存但批准写入中断时，重启复用成功结果完成批准，不再调用模型。关闭该能力需同时调整原稿服务策略；仅 AI 不可用时仍保留人工审批，不放行未经确认的新增。管理页展示 AI 摘要或人工兜底提示；钉钉待审卡片有 AI 摘要时不再重复文件名摘要，调用失败使用原始变更清单的简短摘录；结果卡片不重复摘要。待审和结果均用分隔线分段；`aiUnavailable=true` 明确提示“AI 暂不可用，已转人工确认”，由原稿服务按持久化失败状态上报，不能根据缺失摘要猜测失败。

### Web任务新增与变更

数据源为「智能信息化部项目进度管理 / Web任务管理」，源表 ID 固定在 [src/task-sync/config.ts](src/task-sync/config.ts)，字段映射见 [src/task-sync/tasks.ts](src/task-sync/tasks.ts)。

1. 启动时立即扫描，之后每 5 分钟执行一次；单进程不重叠扫描。
2. 使用 Streamable HTTP 初始化 MCP 会话，通过 `query_records` 每页最多读取 100 条，支持 JSON/SSE 响应。错误、重复或不可恢复游标会使整轮查询失败。
3. 首次完整扫描保存基线，不通知历史任务。后续按记录 ID 和各字段 SHA-256 指纹检测新增/变化。
4. 仅为待通知任务解析人员姓名：调用 `search_entities`，按企业 ID 与用户 ID 精确匹配；同一人员的展示姓名或列表顺序变化不触发更新。
5. 将本轮快照和待发事件一起写入 PostgreSQL，再发布 `web_tasks`；入队失败时保留原事件，下一轮优先重试。
6. 通知展示当前内容；更新项列出变更字段。每批最多 5 项，摘要过长时截断。使用独立跳转 ActionCard，底部「查看任务表」单按钮通过 `btns` 打开原钉钉 AI 表格地址，保留 `entrance=data` 和 `sheetId` 参数；正文不重复放链接，访问仍遵循表格自身权限。

| 监控字段               | 通知展示                 |
|------------------------|--------------------------|
| 功能名称               | 任务名称                 |
| 优化内容               | 需求摘要                 |
| 所属系统、状态         | 所属系统、状态           |
| 需求方、产品人员、人员 | 需求方、产品、开发的姓名 |

日期、附件、父记录当前不参与变化检测。空名称记录暂不作为任务，后续填入名称时算新增。未填人员显示“未填写”，无法确认姓名显示“姓名不可见（详见任务表）”。

同步状态跨天与重启保留。删除任务本身不通知，其指纹仍保留；重新出现且内容相同不会重复发。轮询只能看到扫描时的状态，五分钟内的多次修改可能合并为一次更新。

启用 AI 时，在第 5 步写入前按最多五项一批生成摘要或记录失败结果。源表锁也覆盖该过程；较大批次会增加本轮耗时，同一进程不会重叠扫描。

分页或人员查询失败时不推进本轮快照。`pendingBatches=0` 仅表示没有等待入队的批次，不代表通知已送达。历史补发单独处理，不重置基线。

`preview` 不发送、不修改基线；未初始化时展示最多 5 项样例，初始化后只预览新增/变化项。状态中的 `knownTasks` 包含保留指纹的已删除任务，不能始终等同于表内当前记录数。

### App / Web QA 日报与回顾

群聊卡片适配客户端现有宽度：各区域使用空行分段，产品分布使用 Markdown 列表，避免普通换行被合并。App 展示名省略 `NEEWER` 前缀，`Control Center` 统一简称 `NCC`（统计、BUG 标题和重点摘要一致），采集匹配和原数据名称不变；BUG 编号、产品与优先级为一段，摘要与负责人分别独立成段。保留主要存量的零值，省略产品内零值、延期/其他的零值和零次流转；四类主要流转全部为零时明确说明，不能据此断言没有改派或其他变化。首日清单只在明细页和历史回顾标注固定日期，日报卡片不展示；“今日新建”不重复展示“新建”标签。正文不设置宽度，详情窗口参数不控制群聊卡片宽度。

App 产品为 **Studio（19）、Control Center（21）、Home（18）、Teleprompter（23）、Studio Tablet（20）、NEEWER Flash（38）、NEEWER Mic（22）**，通过 `ZENTAO_PRODUCTS=19,21,18,23,20,38,22` 配置；Web 产品为 **ERPQ7（12）、SZQ8WMS（14）、工厂ERPQ9（15）、P1财务系统（17）、项目管理系统（32）**，通过 `ZENTAO_WEB_PRODUCTS` 配置。名称采用唯一完整匹配，也支持 ID；按产品全量读取，不用项目 ID 排除未关联项目的历史问题。已有部署需要同步更新服务器的 `ZENTAO_PRODUCTS` 并重新创建 API 容器，使进程读取新范围；产品范围变化后使用独立快照和首日基线，首日不与旧范围计算趋势，旧历史按原范围保留。

API 进程分别运行 `${NOTIFICATION_QUEUE_NAME}-qa-reports` 和 `...-qa-reports-web`，时区为 `Asia/Shanghai`，每天 17:30 完整采集并持久保存快照，周末和节假日也采集；工作日日历仅决定是否通知。两个报告独立开关、范围、队列和渠道。采集最多尝试 3 次，从 60 秒开始指数退避；工作日最终失败发送不可用提示，不将缺失数据填为零。

日报指标：待修复为 `active`，待回归为 `resolved/fixed`，延期为 `resolved/postponed`；其他解决方式且未关闭单列。统一独立跳转 ActionCard 显示当前存量、较可比上一自然日完整快照的净变化、系统分布和最多三条程序选定的重点，不使用横线和宽表格。正文不绑定整卡跳转，底部「查看日报明细」是独立按钮；BUG 编号保留独立链接，以 `dingtalk://dingtalkclient/page/link` 包装并编码禅道地址，使用 `pc_slide=false` 在 PC 外部浏览器打开（[钉钉消息链接说明](https://open.dingtalk.com/document/orgapp/message-link-description)）。[src/reporting/digest.ts](src/reporting/digest.ts) 只构造事实，[src/reporting/formatter.ts](src/reporting/formatter.ts) 组织业务展示；消息保留普通链接及 `openIn` 用途，[钉钉渲染器](src/notifications/channels/dingtalk-renderer.ts) 在发送时转换链接，业务层不依赖钉钉协议。原始快照和历史页面仍保留普通禅道地址。AI 只改写程序已经选定的重点，缺少摘要时继续显示原始标题，不能改变重点集合；重点优先 P1、重新激活、优先级变化、新建和未指派，普通旧问题仅变化或跨越 7/30/90 天阈值时展开，周五另展示创建满 30 天的遗留项与上周同期净变化，仍只发一条。

账号密码配置完整时，每次采集登录获取新 Token；也可使用单独 Token。产品、BUG 和必要的人员查询全部成功后才保存快照。人员按账号精确解析，不可见姓名保留账号。缺失页、错误记录或人员查询失败不推进基线。

`qa_daily_snapshots` 和 `qa_report_baselines` 由部署环境预置。前者按范围版本、自然日冻结完整 BUG 事实、摘要、通知事件和入队时间；后者冻结首次成功采集的未关闭 BUG 集合，不加入后续新建。范围版本包含报告类型、禅道安装地址、产品配置和分类版本。快照与首日清单原子写入，同范围 advisory lock 避免并发采集；日报入队失败不丢弃快照。每次完整写入清理超过 90 天的日快照，首日清单长期保留；未提供修改或重置基线接口。

昨日比较只使用同范围前一自然日的完整快照，展示两端实际采集时间；没有昨日、范围改变时不伪造趋势。按 BUG ID 计算新建、进入/移出范围、转待回归、关闭、重新激活、改派和优先级等净状态差异；移出范围只标待核实。双快照不能重建期间反复流转次数。初始集合仅明确 `closed` 才计闭环，重新激活恢复未闭环计数。节假日后的重点变化覆盖上次已入队日报以来的区间，昨日存量仍独立对比。

启动时可在当天 17:30–19:30 补采；窗口外和过期通知跳过，不在次日发送旧日报。原 App 日报去重前缀保持兼容；App/Web 事件类型与渠道独立，通知任务 ID 稳定，重试复用原任务并保留最终送达状态。日报快照里的 `queuedAt` 只表示入队，不表示已经送达。

「查看日报明细」通过 `QA_REPORT_PUBLIC_URL` 指向 `GET /reports/qa`。管理平台及独立 HTML 页面只展示北京时间今天及此前六个自然日的快照，日期带标明未采集日；过期或未来的日期链接转为窗口内最新可用日报，窗口内缺失日期显示空状态。按禅道产品分为可折叠项目，默认查看未关闭 BUG，`all=1` 包含已关闭项；未解决的老 BUG 不受七天创建日期限制。对比仅使用窗口内前一自然日，缺失时不跨日补比。独立页面在服务端渲染并转义外部文本，无浏览器业务脚本或禅道凭据，沿用现有内网访问边界。新 API `GET /api/v1/reports/qa/recent` 返回七日索引、所选日期的项目清单及前日净变化，参数为 `profile=app|web`、`date=YYYY-MM-DD` 和可选范围版本 `scope`。页面移除首日追踪、长期统计和任意对比日期；原 `GET /api/v1/reports/qa/history` 归档查询及通知所需的 90 天快照、固定初始基线仍保留。页面、归档查询和预览均不改变基线，不触发通知。

日历通过 `CalendarProvider` 获取当年和次年的 holiday-cn 年度数据，校验政府来源和完整性，再合并跨年安排。有效缓存 24 小时检查更新，故障时可使用已验证缓存或内置 2026 年数据；缺少有效日历的年份暂停发送。次年尚未公布的日历错误不等于当年日报故障。

可配置 `QA_REPORT_CALENDAR_FILE` 使用自定义 `{ years, holidays, workdays }` 日历；文件模式替代自动来源。调度注册失败后台按 1–30 秒退避重试，Redis 故障不会阻塞独立 HTTP 接口。

### DeskFlow 客户端更新

`src/deskflow-update` 在完整配置 GitLab Release 来源后注册
`GET /deskflow/Version?currentVersion=<semver>`。当前版本与清单版本均使用完整语义版本校验和比较，
因此 `0.10.0` 高于 `0.9.0`；相同版本或客户端版本更高时返回
`{ updateAvailable: false, latestVersion }`，发现新版本时同时返回绝对 `downloadUrl`、64 位
`sha256`，以及可选 `size` 和 `releaseNotes`。接口所有成功和受控失败响应均使用
`Cache-Control: no-store`；缺少、重复、未知或非法查询参数返回 400，GitLab 不可用或发布元数据损坏返回 503。

模块通过 GitLab Releases API 选择最高语义版本标签（支持 `v0.2.1`），读取该 Release 中最多 64 KiB 的
`Version.json`，并严格核对版本、ZIP 附件名称、SHA-256 和大小。GitLab 项目和 Generic Package 可以保持私有：
返回的 `downloadUrl` 指向 `GET /deskflow/downloads/:tag/:fileName`，RelayHub 仅代理 Release 明确声明的 ZIP，
在服务端注入只读 Token，不向客户端暴露凭据。下载过程使用流式转发，不将完整安装包载入内存。配置了模块时，
部署健康检查会实际读取 GitLab Release，避免上游或元数据不可用时切换服务版本。

### 禅道 BUG 定时统计

新增 BUG 的实时通知见下节，与定时统计独立。

`src/zentao-statistics` 将原手动统计接入 API 进程。配置 `ZENTAO_STATS_ENABLED=true` 与 `ZENTAO_STATS_WEBHOOK_URL` 后，每天北京时间 **17:00（含周末和节假日）** 向钉钉连接器提交一份 App + Web 统计。URL 必须为 `https://connector.dingtalk.com/webhook/flow/<流程标识>`，视为凭据，不出现在日志、状态响应或版本控制中。默认关闭；启用要求 PostgreSQL、Redis、有效禅道凭据及两个产品范围。

任务复用 `ZENTAO_BASE_URL`、`ZENTAO_TOKEN` 或 `ZENTAO_ACCOUNT/ZENTAO_PASSWORD`，App 范围读取 `ZENTAO_PRODUCTS`，Web 范围读取 `ZENTAO_WEB_PRODUCTS`。当前为 App 7 个产品（19、21、18、23、20、38、22）和 Web 5 个产品（12、14、15、17、32）。不依赖 QA 日报开关、机器人或 AI；17:30 的 QA 快照与日报沿用自己的调度和基线。

独立 BullMQ 队列为 `${NOTIFICATION_QUEUE_NAME}-zentao-statistics`，时区 `Asia/Shanghai`，cron 为 `0 0 17 * * *`。当天 17:00–19:00 启动可补采一次；窗口外或跨日任务跳过，不用次日实时数据冒充昨日统计。每个任务最多尝试 3 次，从 60 秒开始指数退避，Redis 启动/注册失败在后台恢复，不阻塞 HTTP。

完整读取两个范围的所有产品和 BUG 分页后才生成结果；分页缺失、重复 ID、页数改变、产品重叠、读取失败或采集跨过零点均不提交部分结果。排除已删除及已关闭 BUG，不按项目 ID 过滤老 BUG。`active` 为待修复，`regression` 为已解决且 fixed 的待回归项，`postponed` 为已解决且延期项，`other` 为其他已解决但未关闭项；`unclosed` 是这四项之和。

请求方法 `POST`，`Content-Type: application/json`。载荷兼容手动脚本的 schemaVersion 2：

| 字段 | 内容 |
|---|---|
| `schemaVersion` / `event` / `scope` | `2` / `zentao.bug.statistics` / `unclosed` |
| `date` / `timezone` | 北京日期 `YYYY-MM-DD` / `Asia/Shanghai` |
| `startedAt` / `finishedAt` | 采集起止时间，格式 `YYYY-MM-DD HH:mm:ss +08:00` |
| `productCount` / `totals` | 总产品数 / 五个统计字段的合计 |
| `groups[]` | `group`（App/Web）、`productCount` 及五个统计字段 |
| `products[]` | `recordKey`、`date`、`group`、`productId`、`productName`、`displayName` 及五个统计字段 |
| `products[].recordKey` | `zentao-bug-stats:<日期>:<产品ID>`，用于连接器按同日同产品更新记录 |

PostgreSQL 的 `zentao_statistics_runs` 保存统计和提交回执，按禅道地址、产品分组及接收目标的哈希范围隔离，并通过数据库租约避免并发提交。同一天已确认接收的任务不再提交；首次完整统计在请求连接器前冻结，重试和重启复用同一份数据。HTTP 超时或接收成功但本地记账失败可能造成重试，因此连接器应按 `recordKey` 更新，不能假定外部严格只收到一次。连接器 2xx 和有效业务回执只记为 `accepted`，不代表流程后续写表完成，最终结果查看钉钉流程执行记录。

- `GET /api/v1/zentao-statistics/status`：是否启用、调度状态、产品范围、最近一次运行日期/状态/尝试次数、统计合计和接收回执。`latest.status` 为 `pending`、`failed`、`accepted` 或 `skipped`。
- `GET /api/v1/zentao-statistics/preview`：实时采集并返回 `{ payload, submitsToConnector: false, savesSnapshot: false }`，不调用连接器、不保存记录；来源不可用返回 502。
- 进程内只读能力：`zentao-statistics.status`、`zentao-statistics.preview`。没有对外手动提交接口。

部署先在本地 `.env` 补齐这两个配置，使用 `deploy.bat` 同步到服务器。部署验收包含统计调度器；可以访问 preview 核对产品和字段，正式提交由 17:00 调度执行。

### 禅道新增 BUG 回调

`src/zentao-bugs-events` 的 `submissions` 接口要求调用方显式传入 `submissionSource`。首次
`ai_one_click` 提交接收提示词及分类附件，从提示词匹配禅道产品，AI 根据提示词、日志及可选的
`reference_image` 生成标题、
优先级、操作步骤、预期结果和实际结果。优先级只读取当前用户提示词明确指定的唯一 P1～P4；未指定或
同时出现多个候选值时固定为 P3，不从日志、图片、影响范围或上一轮结果推断。严重程度固定为 3，客户端
旧字段 `pri`、`severity` 不覆盖 AI 分析提单结果。标题由当前页面或执行操作与缺陷描述组成，整体最多 30 个
Unicode 字符；步骤以普通用户视角使用通俗中文描述，Activity、Fragment、类名和控件 ID 等仅作为分析
证据，不直接进入步骤。步骤数据不携带序号，由展示层统一编号，实际结果使用“N. 实际结果”关联对应操作。指定应用
请求字段 `echo` 控制链路；缺省或为 `true` 时，归因结果只作为分析字段返回，不自动创建 BUG，也不自动发送钉钉通知，分析完成后记录进入
`decisionStatus=awaiting_confirmation`，客户端展示结构化结果并决定下一步。为兼容正常提单调用，`echo=false` 恢复按归因结果自动创建 BUG 或发送钉钉。AI 结构化结果始终包含
`assignedTo`；请求可提前提供指派账号并作为 AI 上下文，但首轮日志接收不要求该字段。只有
实际进入禅道 BUG 创建阶段时才验证最终指派人，输入与 AI 结果均为空时记录
`Invalid log submission field: assignedTo`，且不调用禅道创建接口。禅道 BUG 正文只写操作步骤、实际结果
和预期结果，三个区块之间各保留一个空白段落；AI 的 `summary` 与 `suspectedCause` 仅保存在内部分析
记录中，不写入缺陷正文。

`submissions` 不接收或转发 `type`、`project`、`execution`、`story`；传入时按未知字段拒绝。缺陷类型、
项目、执行和需求不参与 AI 分析或该链路的禅道创建请求。管理员使用的底层 `POST /create-bugs` 仍按
禅道直建契约支持这些字段。

multipart 附件继续使用顺序对应的 `files[]` 与 `categories[]`，并可选传入等长的
`attachmentRoles[]` 描述业务用途。合法组合为 `log/source_log`、
`screen_recording/defect_recording`、`screenshot/defect_screenshot|expected_screenshot|reference_image` 和
`other/other`；附件整体可省略，日志、录屏和图片均不单独必传，未传角色时兼容旧调用。角色随附件持久化、参与幂等指纹并在提交查询结果中返回，
不会作为字段转发给禅道附件上传接口。`defect_screenshot` 与 `expected_screenshot` 使用禅道编辑器图片
链路分别写在实际结果和预期结果正文之后，不添加统一的“相关截图”标签，也不出现在 BUG 附件列表；
未标角色的截图延续普通附件行为。`reference_image` 仅用于 AI 分析，不上传为禅道普通附件，也不写入
禅道富文本。两种分析来源均可向模型传递
PNG/JPEG 格式的 `reference_image` 及本次接口 `prompt` 等必要文本上下文，不传递
`defect_screenshot` 或 `expected_screenshot`；每次最多
4 张、原始数据合计最多 6 MiB，超出数量、大小或格式限制的参考图不进入模型请求并写入分析警告。
`defect_screenshot` 和 `expected_screenshot` 不传给模型，图片仅保留为后续禅道附件或富文本输入。
BUG 已创建后若截图上传或富文本回写失败，提交仍返回创建成功，并通过 `outcome.richText.warning`
提示客户端手动补充截图，不把局部失败误报为整张 BUG 创建失败。

回显模式下，客户端直接确认时调用 `POST /submissions/:submissionId/confirm`，请求体为
`{ action: "create_bug", requestId, analysisRevision, token, editedSteps?, editedActualResult?, editedExpectedResult? }`；`editedSteps` 可选，最多 8 项、每项最多 300 个字符，支持修改、新增、删除和调整顺序。步骤数量或顺序变化时，客户端应同时传入 `editedActualResult`（最多 800 个字符）并更新其中的第 N 步引用；`editedExpectedResult` 可选，最多 800 个字符，用于覆盖 AI 原始预期结果；未传时沿用 AI 原始实际结果和预期结果。服务端校验当前分析版本和指派人后才创建禅道 BUG，并将修改后的步骤、实际结果和预期结果写入禅道正文；原始 AI 步骤和人工修改结果均持久保存，重复使用同一
`requestId` 返回已有结果，不重复建单。客户端补充说明时调用同一路径，请求体为
`{ action: "reanalyze", requestId, analysisRevision, remark }`；服务端复用已保存的可选日志、录屏、截图和原始提示词，将备注作为本轮上下文重新分析，完成后递增
`analysisRevision` 并再次等待确认。当前文本 AI 适配器实际读取日志和 `reference_image`，录屏会保留并在提单时上传；若要求模型理解录屏画面，需要后续增加视频抽帧或视频模型适配。

每轮有效分析从 `analysisExpiresAt` 起有效 1 小时。过期后将 `decisionStatus` 标记为 `expired`，确认接口返回 HTTP 410 和
`code=analysis_expired`，客户端必须重新创建提交。`analysisRevision` 不匹配返回 HTTP 409，避免旧页面覆盖新结果；已创建 BUG 的记录不能再通过管理员重分析覆盖提单结果。

历史客户端仍可使用二次 `manual_review` 提交传入新的 `submissionId`、上一轮 `previousSubmissionId`、补充 `prompt`，并
按需重新携带日志、录屏或截图附件；服务端继续校验并继承上一轮产品。新客户端优先使用确认接口，因为服务端会复用原提交中实际存在的附件，无需重复上传。为兼容
已有调用，未传 `previousSubmissionId` 且未传 `prompt` 的旧式独立人工提单仍使用显式 `productID`。
新的直接人工提单可不传 `previousSubmissionId`，通过 `prompt` 使用与 `ai_one_click` 相同的
禅道产品匹配逻辑；可选的 `productID` 只做匹配结果一致性校验。该流程不要求日志、录屏或截图，
不检查归因率，但仍需客户端通过 `confirm(create_bug)` 明确确认后才创建 BUG。

统一 AI 请求默认超时为 60 秒。异步提交失败时继续返回兼容展示字段 `error`，并新增结构化
`failure={stage,code,message,retryable,field?}` 供客户端判断。分析阶段分别标识模型欠费、鉴权失败、
限流、额度耗尽、60 秒超时、供应商未完成响应、供应商响应格式错误、模型输出非法 JSON、分析 JSON
字段校验失败及拒绝请求；通知与禅道创建阶段使用独立的 `stage` 和错误码。响应不包含供应商原始错误、
请求地址、提示词或凭据。

生产环境将该模块装配到 RelayHub 主 API，通过内部 8000 端口提供 `POST /create-bugs`、
`POST /submissions`、`GET /submissions/:submissionId`、`POST /submissions/:submissionId/confirm`、管理员接口
`POST /submissions/:submissionId/analyze` 和 `GET /zentao-bugs-events/status`。API 容器使用
`zentao_bugs_data` 卷持久保存日志提交记录；`ZENTAO_BUGS_URL` 指向禅道 v1 产品入口。
部署健康检查要求主 API 注册 `zentao-bugs-events` 模块。

`src/zentao-webhook` 通过唯一入口 `POST /webhook` 接收禅道回调，默认关闭。启用 `ZENTAO_WEBHOOK_ENABLED=true` 需要 PostgreSQL、Redis、禅道连接、产品范围，以及成对的 `ZENTAO_WEBHOOK_TEST_ACCESS_TOKEN` / `ZENTAO_WEBHOOK_TEST_SECRET`。当前阶段所有匹配 App/Web 产品的新增 BUG 均投递到独立的 `dingtalk-zentao-test` 渠道，不 @所有人；不改变日报、任务和发布通知的渠道。

可选配置 `ZENTAO_WEBHOOK_CONNECTOR_URL`，同时向 `dingtalk-zentao-connector` 渠道投递扁平 JSON；留空时只有测试机器人通知。连接器地址仅接受钉钉 HTTPS flow URL，按凭据保存在环境中，不写入事件、任务和状态接口。两路复用通知任务仓储、Redis 队列及 Worker，独立任务 ID、去重和重试；一方失败不会重新发送另一方已完成的任务。转发 JSON 在规则渲染时冻结在任务 `message.data`，重试不再采集或调用 AI；不补发已经发布的历史事件。

连接器请求为 `POST application/json`，每次一个 BUG；新增事件发送全部优先级；编辑事件仅在确认优先级实际变化时转发，升高和降低均发送，单纯点击编辑或修改其他字段不转发。下游流程仍可按 `priority` 决定是否写入或更新。报文包含 `schemaVersion=1`、`source=zentao`、`eventType=bug.created|bug.updated`、`eventId`、`occurredAt`、`recordKey`、`bugId`、`productId`、`productName`、`group`、`projectId`、`projectName`、`title`、`status`、`statusText`、`resolution`、`priority`、`severity`、`action`、`priorityChanged`、`comment`、`operationContent`、`creatorName`、`assigneeName`、`stepsText`、`aiStatus`、`aiSummaryText`、`aiSuggestionsText`、`aiFailureReason`、`bugUrl`。接收流程需同时处理 `bug.created` 与 `bug.updated`，并按 `recordKey` 对同一 BUG 新增或更新；`recordKey` 由禅道安装地址的 SHA-256 和 BUG ID 组成，`eventId` 沿用冻结事件 ID，用于重试去重。项目只取详情的实际关联，未关联时 `projectId=null`，无法取得项目名时留空，不猜测；产品名保留禅道原始名称，人员姓名与卡片一致，不输出英文账号。

`stepsText` 去除 HTML 后保留全文换行，图片提示通过 BUG 链接查看；不使用卡片的字数截断或钉钉跳转协议。AI 成功时 `aiStatus=generated`，`aiSummaryText` 输出完整冻结的问题概述；`aiSuggestionsText` 为兼容旧字段映射保留，但始终为空，不再生成检查建议。未启用或旧冻结记录没有问题摘要时为 `not_requested`，失败时为 `unavailable` 并保留失败代码，摘要为空，两路照常发送事实。旧检查建议不作为问题摘要使用。连接器和每日统计可使用同一地址，接收流程按 `eventType=bug.created` 和 `bug.updated` 分支处理；每日统计仍使用自己的 schemaVersion 2 报文和调度。连接器渠道任务 `sent` 仅表示 HTTP 投递并获接收确认，回执 reason 为 `connector accepted; table write not confirmed`，最终写表以连接器流程记录为准。超时或回执丢失可能导致再次投递，接收流程仍应按事件和记录键去重。

在禅道后台选择 Webhook 类型“其他”，Hook 地址填 `http://192.168.2.82/webhook`，勾选 BUG 的“创建”和“编辑”；启用任务通知时同时勾选「任务 → 创建」。数据属性至少选 `objectType`、`objectID`、`action`，推荐同时选择 `product`、`project`、`actor`、`date`、`comment`、`text`（禅道的“操作内容”字段）。关联项目留空，产品范围使用现有 App/Web 产品；未关联项目的 BUG（`project=0`）正常接收。同步请求只等待本地持久保存，详情查询和通知在后台处理；异步方式需要禅道自身定时任务正常运行。

来源鉴权使用独立的 `ZENTAO_WEBHOOK_TOKEN`（至少 32 字符，调用方发送 `Authorization: Bearer <token>`）；未配置密钥时必须显式配置 `ZENTAO_WEBHOOK_TRUSTED_IPS` 的精确 socket IP。配置密钥后不能通过 IP 绕过，不信任 `X-Forwarded-For`。反向代理部署应保留可验证的来源或使用密钥，不能为方便而放行整个网段。`/webhook` 优先按 Git/发布来源头分流，没有这些来源头且包含禅道动作属性时交给禅道模块校验，不降低原调用方的鉴权要求。80 端口由 Nginx 转发至后台服务；代理只为实际来源为禅道服务器的回调注入独立 Bearer 密钥，不依据客户端提供的转发头放行。Nginx 密钥配置属于部署凭据，限制为管理员可读，与服务器 `.env` 中的密钥保持一致。

BUG 分支接受 `objectType=bug`、`action=opened`（新增）或 `action=edited`/`updated`（编辑）；任务分支见下节，其他动作返回忽略结果，字段缺失返回 400，未授权 401，保存失败 503。返回 202 表示持久接收，**不是已发送**。新增事件以禅道安装地址和 BUG ID 生成稳定 ID；编辑事件还纳入动作时间、操作者和操作内容，避免不同编辑被误判为重复。`zentao_webhook_events` 保存接收、冻结事件、重试状态和去重记录，长期保留避免重启或迟到重试再次通知。

后台按实际 BUG 详情校验产品范围，不信任回调中的产品、标题和链接，不按项目 ID 排除。通知顶部以加粗产品名和少量 emoji 展示：App 为 📱，Web 为 💻，不再带“[测试]”或“BUG”前缀；产品名下方使用可见分隔线，再将“#编号 · 优先级 · 严重程度”放在同一行，随后保留问题标题。摘要区用 📝，人员区分别用 👤 和 🛠️ 标识创建人和指派给；独立“查看 BUG”按钮不变，不显示创建时间；编辑事件在编号与级别行末标注“更新”，不展示会重复引用标题的“变更”操作记录；完整操作内容仍保留在冻结事件和连接器 JSON 中。测试机器人和钉钉 AI 表格连接器使用同一过滤规则：创建事件接收所有优先级，编辑事件只有 `priorityChanged=true` 才生成通知任务。优先对比已持久保存的 BUG 优先级；没有历史记录时仅接受明确的优先级前后值变更记录，并核对新值与当前详情一致，不从标题、链接或其他数字推断。无法确认的首次编辑只保存快照作为后续比较基线；普通编辑仍保存事实与审计，但不生成 AI 摘要或通知。连接器下游自行决定是否写表或更新。问题标题下面使用可见的横线字符分隔摘要区，不依赖客户端对 Markdown 水平线的支持；摘要末尾再用横线分隔人员区，分别显示“创建人”和“指派给”。详情接口的 `steps` 富文本随事件冻结，保留步骤、实际结果、期望结果和列表分段；图片提示通过详情按钮查看，不请求图片或附件。创建人取 `openedBy`，指派给取 `assignedTo`，分别按账号精确匹配禅道用户的 `realname` 并随事件冻结，不用操作人或产品负责人代替。当前指派给谁就展示谁，不猜测开发身份。人员查询失败时保留待处理事件重试；查无姓名时显示“姓名未获取”，不回退成英文登录账号，未指派则明确显示“未指派”。有有效 AI 摘要时，中间只展示一段「AI 摘要」，不重复步骤正文；代码限制最多 80 个可见 Unicode 字符（含省略号）。AI 未启用、失败或旧冻结事件没有摘要时展示「问题原文」，去除 HTML 和脚本样式后合并空白、转义 Markdown，最多 120 个 Unicode 字符（含省略号），超长时提示查看完整详情；失败另作简短说明，空步骤提示查看详情。新增事件发布 `zentao_bug_created`，编辑事件发布 `zentao_bug_updated`，均复用现有通知任务、队列和 Worker；入队重试复用冻结数据，API 暂时失败按 5 秒至 5 分钟退避继续处理。外部发送成功但回执保存失败仍可能重试，不能承诺钉钉严格幂等。

启用 AI 总开关及 `AI_ZENTAO_BUG_SUMMARY_ENABLED=true` 后，新建 BUG 和确认优先级变化的编辑在后台生成一条简短概述：用一至两句说明触发场景与实际异常，仅在原文明确时补充期望行为或已知影响；不生成质量检查、缺项提醒、指派建议或推测根因。底部不再展示「AI 检查建议」。为兼容现有部署，未配置新开关时读取旧 `AI_ZENTAO_BUG_REVIEW_ENABLED`，显式新开关优先，旧开关也仅启用问题摘要。详情接口允许明确的空字符串标题，缺失或非字符串标题仍作为接口数据异常，日报列表校验保持严格。

模型通过统一 `ai.text.generate` 能力读取限长的标题、纯文本描述、禅道的操作系统/浏览器/硬件/影响版本，不传入人员账号、姓名字段、优先级、严重程度、图片或附件地址。输入中的 URL、带标签的凭据和提及人员经过处理；描述最多 6000 个 Unicode 字符，截断与图片未读取状态显式传给模型，不能据此断言未显示内容缺失。不查询历史 BUG、需求或代码，不判断重复缺陷、业务正确性或技术根因。AI 摘要不修改禅道记录、等级、渠道和提醒规则。异步生成沿用 `AI_SUMMARY_TIMEOUT_MS`，超时、拒绝、限流或无效回答时显示简短原文；输入事实与结果/失败原因以 `aiFacts`、`aiSummary` 随冻结事件保存，发布和通知重试不重新生成，已有冻结事件不补做 AI，已冻结的通知任务正文不改写。状态查询、同步接收均不调用模型。

- `GET /api/v1/zentao-webhook/status`：启用状态、后台运行状态、`aiSummaryEnabled`、`aiReviewEnabled`（固定为 false）、`connectorEnabled`、可选的 `connectorChannel`、产品范围、目标测试渠道和待处理数，不返回凭据。
- `GET /api/v1/zentao-webhook/events/<eventId>`：接收、冻结数据、重试原因和 `publishedAt`；该时间仅代表事件已交给通知流程。
- `GET /api/v1/events?type=zentao_bug_created` 或 `zentao_bug_updated` 查询审计；最终投递结果通过 `notifications.tasks.for-event` 能力或 `GET /api/v1/notifications/tasks/<taskId>` 查询。

部署先补齐本地的新配置，执行 `deploy.bat` 同步到服务器，验收同时检查本模块后台任务。普通自动化测试使用替身；真实机器人验证须有用户指定的测试目标和发送授权。


### Git、发布与测试管理

#### 测试管理平台

测试管理平台以“项目集 → 测试任务 → 阶段 → 证据”为核心链路。当前用户界面按 Neewer Home、Neewer Studio、Neewer Flash、Neewer Mic、Neewer Teleprompter、Neewer Control Center (NCC)、Neewer Studio Tablet 七个项目集组织任务，再按 iOS、Android、macOS、Windows、HarmonyOS 展示平台范围；项目集和任务不再区分硬件或软件，历史记录读取时会丢弃旧的类型字段。任务只保留一份，关联的平台、设备和执行证据在任务详情中维护，避免跨端测试重复建账。项目集和平台目录由测试管理模块统一提供，历史别名在读取时归一化为规范名称。当前流程统一为“待提测 → 待测试 → 测试环境 → 预发环境 → 内测 → 测试通过 → 已上线”。

`src/testing` 继续保存 CI 测试运行和底层质量门禁；测试平台只保存交付归属、阶段状态、负责人、阻塞项和证据索引。阶段推进和阻塞状态持久化，历史证据仅供查看，不再提供登记入口，也不把缺失证据自动当作通过。提测单、测试计划和用例附件是可选资料，允许先手动推进流程，不作为阶段推进门槛。AI 后续通过统一 `ai.text.generate` 为需求评审、测试设计、日志聚类和报告摘要提供建议，不能直接修改测试结果或代替人工门禁。

平台总览入口为 `/management`，任务管理为 `/management#tasks`，数据设置为 `/management#settings`（兼容 `/management?view=settings`）；只读看板为 `GET /api/v1/management/board`。项目集、测试任务、任务状态/阶段编辑和阶段推进分别使用 `/api/v1/management/projects`、`POST /api/v1/management/tasks`、`PATCH /api/v1/management/tasks/{id}` 和 `/api/v1/management/tasks/{id}/advance`。任务详情保留历史证据的只读展示，不提供登记证据接口。新建任务支持任务主责、多人任务支撑、多人相关人员、P0–P3 优先级及适配平台；任务详情的测试方案按适配平台保存兼容矩阵、测试内容、预计完成时间和实际完成时间，两个时间字段按日期（YYYY-MM-DD）填写，可留空或清除，不自动推进阶段，保存在任务 JSON 的 testing[targetId] 中；提测附件在任务详情通过 Multipart 单独上传，附件通过 `GET /api/v1/management/task-attachments/{id}` 下载。适配端设置使用 `GET/PATCH /api/v1/management/targets`，平台目录包含 iOS、Android、macOS、Windows、HarmonyOS，并保留历史自定义端的读取兼容。任务记录不再区分硬件/软件，创建表单不含版本、固件或关联设备；任务进度与阶段内状态分别保存，可标记阻塞与完成，可选测试阶段允许定位或回退。当前提供内存和 PostgreSQL 仓储；发布前报告通过 `src/test-reports` 的规则集和生成接口读取测试任务，后续再接入提测单结构化解析、设备矩阵和报告快照扩展。

发布前报告页面入口为 `GET /api/v1/test-reports/{id}/page`，生成接口为管理员 `POST /api/v1/test-reports`，规则集可通过 `GET /api/v1/test-reports/rules` 查询并通过管理员 `PUT /api/v1/test-reports/rules/{id}` 更新。任务详情在内测阶段提供“变更为测试通过”，通过后可一键生成并查看报告；生成失败保留测试通过阶段，生成成功也不会自动上线。生成沿用管理员令牌鉴权，浏览器只在本次请求中使用令牌。`GET /api/v1/test-reports?candidateId={id}` 查询任务最近的报告快照，重新打开任务时无需再次生成。当前阶段冻结项目规则、任务平台结果、报告规则中的兼容机型和禅道产品范围的未解决 BUG，渲染 HTML、PDF、DOCX 与 Markdown 并计算 SHA-256 指纹；相同任务、规则版本和输入快照通过源指纹复用既有报告，避免重复生成。报告表由部署运维在服务器数据库一次性创建，不在应用启动时执行 DDL，也不写入模拟任务。需求文档与提测单解析、测试计划、设置页兼容矩阵、AI 风险评估、公共指纹验证和 DeskFlow 证据仍按 REQUIREMENTS.md 的后续阶段实现。报告结论在任务及适配平台测试通过后采用规则配置，不代表 AI 风险评估或上线门禁已通过；SHA-256 指纹仅为内容摘要，尚无签名和验真接口。报告只读取生成时的快照，页面刷新不会重新查询禅道。 平台内与独立报告共用转义后的文档模板，采用正文外侧贯穿封面与章节的左侧吸顶目录（窄屏折叠）、从“一、测试结论”开始的连续章节和按冻结缺陷计算的优先级分布；兼容机型按冻结的平台标识归类，保留任务适配平台的顺序，仅包含所选平台的启用机型；亮暗模式跟随系统并记忆手动选择，提供阅读位置、上一节/下一节、目录定位、内容指纹复制与打印。缺陷图表支持优先级悬浮联动，点击后定位并筛选冻结列表；单行缺陷标题可打开详情弹层，支持 Escape 和遮罩关闭。筛选只影响当前阅读视图，打印及文件下载始终包含完整快照。独立页面通过限定路径的阅读脚本和样式加载交互，打印固定使用亮色，数据范围说明会完整展开。

管理平台采用 React + Vite + TypeScript，定位为集成数据和配置平台。`frontend/index.html` 是页面入口，`frontend/app` 管理固定外壳、导航、主题与页面选择；`frontend/features` 按业务组织视图；共享控件和请求入口放在 `frontend/shared`，平台样式独立维护在 `frontend/styles/platform.css`。`frontend/app/modules.ts` 统一登记已实现的业务入口；提交设置、通知设置和设备管理属于后续扩展，当前没有这些页面或保存接口。

`frontend/tsconfig.json` 是编辑器自动发现的前端配置入口，继承根目录 `tsconfig.frontend.json` 的严格类型规则；后者同时检查 Vite 构建和本地开发脚本。`frontend/vite-env.d.ts` 显式引入 `vite/client`，为 PNG/SVG 等静态资源及构建期虚拟模块提供类型，避免命令行通过而编辑器把前端文件识别为普通 Node 项目。

`src/management-ui` 作为独立 `RelayModule` 在应用中装配，提供 `/management` 及 `/management/assets/<内容哈希文件>`。后端业务模块继续提供原 JSON API；平台外壳不访问仓储，访问控制继续由各业务路由执行，隐藏前端入口不能替代鉴权。生产构建先运行 Vite，将 HTML、JS、CSS、图片与 manifest 写入 `dist/frontend`，再编译 Node 源码；Docker 和部署归档均包含前端构建输入。HTML 不缓存，带哈希资源长期缓存，静态路由只允许固定目录和文件名/扩展名，不公开 `.env`、源码或 source map。管理页面的脚本 CSP 使用 `script-src 'self'`，不依赖内联脚本或动态求值；旧业务视图的动态样式仍需要 `style-src 'unsafe-inline'`。

平台总览、任务管理、数据设置在同一 React 外壳内切换；侧栏首次加载/刷新默认收起，页内切换不会重建侧栏。旧 `#overview`、`#execution`、`#evidence`、`#projects` 地址进入任务管理，`?view=settings` 进入数据设置。智能周报（`#weekly`）、App/Web QA 日报（`#qa?profile=app|web`）和发布报告（`#reports?id=<报告编号>`）也在同一外壳内切换；已访问页面保留组件状态，导航记住各页面的筛选和报告参数。报告模块的数据读取独立于任务看板，任务 API 不可用不会阻止报告页面打开。日报与发布报告继续保留独立 HTML/下载地址。四套主题为白昼蓝图、暖纸青松（亮色）及深海微光、墨夜琥珀（暗色），继续使用 `relayhub.theme` 保存稳定主题 ID；旧数字偏好迁入亮色主题。`src/management-ui/themes.ts` 维护名称和模式，`frontend/styles/theme-colors.css` 只定义颜色，首屏渲染前应用偏好。主题不改变尺寸、间距、字体、组件位置或动画；任务详情、下拉框、上传区与公共控件使用同一组语义颜色。

任务总览、项目目录和任务卡片已迁为 React：`TaskBoard` 按项目 ID 保留选择，`TaskCard` 按任务 ID 保留 DOM 与焦点；看板布局维护在 `frontend/features/testing/task-board.css`，卡片与排序控件样式维护在 `task-card.css`，平台图标使用本地 SVG。排序从最新看板取得完整项目/同项目任务 ID 集合，支持拖动、Alt + 上下方向键，以及任务拖动手柄内的上移/下移按钮。保存期间禁止重复排序；不提前改写本地顺序，接口成功后以最新看板为准。请求拒绝后重读数据，保存成功但重读失败时明确提示“已保存、待刷新”，不自动重放写请求。

`frontend/shared/api.ts` 提供统一同源 JSON/Multipart 请求、超时、取消和错误处理；结构化错误正文保存在 `ApiError.details`，不能覆盖错误类型、消息或 HTTP 状态。`board-store.ts` 为首页、任务和设置提供同一看板快照；较新读取取消旧请求，迟到的旧结果不覆盖新状态，刷新失败保留上一次有效数据。人员增删确认成功后先更新共享快照并作废旧读取，再刷新一次；刷新失败不撤销已经完成的写入。首次进入任务/设置不重复读取看板。旧 `relayhub:settings-saved` 仅保留一个过渡刷新监听，旧平台设置内部不再重复广播，已移除 `relayhub:board-updated` 全局数据广播。

`frontend/shared/FeedbackProvider.tsx` 提供整个平台唯一的 `notify` / `confirm` 入口，任务、设置及过渡脚本均复用；提示和确认样式独立维护在 `feedback.css`，使用当前主题变量。提示居中显示，连续消息替换旧计时，鼠标悬停或键盘焦点停留时暂停自动消失。确认请求顺序处理，组件卸载时取消未决请求。共享 `Dialog` 将背景设为 inert、锁定页面滚动、约束键盘焦点并恢复原有焦点与 inert 状态；Esc 只关闭当前确认，不穿透到后面的未保存任务详情。

新建任务已迁入 `NewTaskDialog`，由顶栏 React 按钮打开，`new-task-model.ts` 管理草稿、配置同步和请求字段，`new-task.css` 维护布局。项目、类型、优先级和人员字段共用 `frontend/shared/Select.tsx`，支持人员搜索、多选和键盘操作；`useAnchoredPopover` 使用浏览器 Popover 顶层避免菜单被滚动容器裁切，关闭时清理定位与事件监听。配置刷新只移除失效人员/平台，不清空其他草稿或重选已取消的平台；原项目被删除时要求用户重新选择，不自动改挂项目。保存期间禁止重复提交，写入成功与列表刷新失败分开提示，已成功但响应损坏时先读取列表核对。新建后显示对应项目的任务，保留现有排序。

任务创建接口在没有指定适配范围时沿用项目平台；显式提交空数组表示不选择平台，不再回退为全选，指定的平台必须属于该项目。创建时不接收提测单，附件继续在任务详情单独上传。

管理页面已全部由 React 组件驱动，构建不再提取后端 HTML/CSS/JS 字符串，也不使用旧模板、虚拟模块或脚本桥接。`TestingWorkspace` 首次进入任务或设置时加载，导航只隐藏视图，保留草稿与 DOM。任务详情和项目编辑弹层使用共享 `Dialog` 与独立 Portal，确认框保留背景 inert、草稿和焦点。Vite 直接构建 React 入口。样式按以下归属维护，组件直接导入自己的 CSS，不依赖先访问其他页面加载样式：

- `frontend/styles/foundation.css` 只维护文档默认值；`theme-colors.css` 是主题颜色的唯一来源；`platform.css` 负责平台外壳。
- `frontend/styles/controls.css` 维护基础按钮和表单元素；共享选择器、文件选择器、反馈和品牌图标分别由 `frontend/shared` 中对应 CSS 维护。
- `task-board.css` 负责看板布局；`task-card.css` 负责卡片和排序控件；`new-task.css` 负责新建任务弹层；`task-detail.css` 负责详情弹层及工作页面。已移除两份 `*-base.css`，不再使用基础文件加末尾补丁的方式覆盖布局。
- 修改样式时直接修改所属组件的默认规则；交互状态和媒体查询保留在该组件文件内。主题只改语义颜色，不添加布局规则。共享控件的局部差异限定在业务组件内，不能写进全局默认样式。

智能周报由 `frontend/features/weekly/WeeklyPage.tsx` 驱动，组别/职位使用共享选择器，写回复用统一确认。配置、预览、写回使用同步忙碌锁，失败保留草稿，不自动重试写操作；配置修改或扫码更新使旧预览失效，写回仅使用确认过的 `runId`，核对响应中的 `status=applied` 和运行 ID 后才显示成功。HTTP 202 本身不代表完成。MCP URL 在输入框中遮蔽、保存后清空，不存入浏览器存储；本地只记住连接 ID。扫码轮询仅在周报页可见时进行，取消、过期和卸载清理计时与读取；失效连接可以重新填写，不要求用户手动清理浏览器数据。

日报由 `frontend/features/reports/QaPage.tsx` 读取最近七天的冻结快照，取消旧请求，迟到的结果不能覆盖新的范围/日期；同一范围重新读取时保留已有内容。日期与 BUG 筛选同步浏览器历史，分享链接带实际快照日期、范围版本和包含已关闭项的参数。按项目展开/折叠，展开状态在页内导航和日期切换间保留；搜索项目、BUG 编号、标题或负责人，每个项目首次显示 20 条，可继续展开清单。`src/reporting/recent.ts` 负责七日窗口与项目投影；`src/reporting/bug-status.ts` 是浏览器与快照服务共享的纯分类函数。缺少对比快照不计算假趋势，缺失 BUG 仍标待核实，入队不表述为送达。页面不调用实时采集、AI 预览或通知 API。

发布报告页面只通过编号或本站报告链接读取已有快照，不生成报告、修改数据或调用模型；内容、缺陷和指纹来自同一保存记录，目录跳转不改变平台路由。当前没有报告列表接口，因此入口提供按链接/编号打开；下载支持 PDF、DOCX、Markdown，均读取同一冻结快照，不重新查询禅道。下载菜单在 Windows 推荐 DOCX、macOS 推荐 Pages 可编辑的 DOCX、手机和平板推荐 PDF，所有格式始终可手动选择；原生 .pages 需在 Pages 中另存。独立页面继续支持浏览器打印，指纹真伪校验接口仍属于后续需求。PDF 复用报告模板的亮色打印版，由服务器 Chromium 渲染；Docker 运行镜像安装 Chromium 与 Noto CJK 字体，普通本地运行需安装 Chromium、Chrome 或 Edge。渲染禁用脚本与外部请求，最多同时处理两份 PDF，30 秒超时关闭浏览器；渲染失败返回可重试错误。DOCX 使用原生 OOXML 段落与表格，保持可编辑；生成物存储、签名和文件哈希尚未实现。

`frontend/public/report-document.css` 供发布报告视图和独立报告页共用；QA 日报单独使用 `frontend/public/qa-report.css`，避免报告样式相互覆盖。管理平台使用当前主题变量，独立页采用浅色打印版，不依赖浏览器业务脚本。两份样式分别由受限固定路径 `/management/report-document.css`、`/management/qa-report.css` 提供，采用 `no-cache`，不开放任意目录。打印隐藏交互入口，独立日报项目默认展开以供完整打印；窄屏下 BUG 清单改为紧凑行。发布报告保留页边距和页码，表格在窄屏容器内横向滚动。配置的兼容机型不表述为已验证机型。


设置中的平台配置与人员配置共用 `frontend/features/settings/SettingsSection.tsx` 与 `settings-section.css`，默认收起，使用 `relayhub.settings.section.v2.<分区>` 独立保存展开状态。切换导航、刷新看板不重建分区；标题栏支持键盘操作，内容自然展开，不使用高度动画。两项配置的标题右侧均提供新增入口，通过 `SettingsActionButton.tsx` 统一新增与删除按钮。人员列表占据完整宽度，支持按姓名搜索和按角色展开；平台配置不提供搜索框。

`PersonnelSettings.tsx` 管理人员列表与删除，`AddPersonnelDialog.tsx` 提供独立新增弹窗，`personnel-model.ts` 校验联系人字段和用户 ID，`personnel-settings.css` 维护布局。弹窗通过 `GET /api/v1/management/personnel/lookup?name=姓名` 只查询联系人，不写入人员配置；结果展示部门、职位、工号和 userId，选择身份并确认后通过 `POST /api/v1/management/personnel` 新增。同一角色下已配置的联系人不可重复选择，无匹配结果时禁止提交。修改姓名或人员类型清除旧候选，失败保留输入和选择，关闭弹窗清空草稿；查询和保存期间禁止关闭及重复提交。成功后关闭弹窗、展开对应分组并短暂高亮新人员，同时同步新建任务候选。已停用记录显示状态并从任务候选中排除，当前未提供人员启停操作接口。

任务卡片、适配端选择和设置页共用 `platform-icons.ts` 中的平台图标，覆盖 iOS、iPadOS、Android、Android Tablet、macOS、Windows、HarmonyOS；自定义及未知平台显示通用图标。平台名称保留为可访问文本，SVG 以内嵌 data URL 随页面交付，兼容 `img-src data:`，无需访问外部图片服务。图标来源、版本及平台映射见 [平台图标说明](src/release-testing/brand-assets/platform-icons.md)。

项目目录、当前项目标题、新建任务的项目选择器及设置页项目分组共用 `project-logos.ts` 的通用默认图标。项目名称不会映射到内置品牌图片；上传的 PNG、JPG 或 WebP 经过四角拖动裁剪后保存到项目记录的 `logoDataUrl`，可替换、删除并恢复通用默认图标（单个不超过 512KB）。新增项目平台使用通用默认图标，已有项目没有上传图片时也使用该默认图标。

任务详情由 `frontend/features/testing/TaskDetail.tsx` 驱动，使用独立 `task-detail.css` 维护布局、控件和响应式状态。它采用固定外框、验收阶段路径和固定操作栏。桌面与窄屏均通过任务摘要、需求内容、提测内容、测试方案和阶段证据五个标签切换；记录每页七条、附件每页六条，保留全部历史记录的访问入口。分页始终位于资料区底部，不随当前页的记录数量上下移动。常规屏幕尽量一屏完成操作，内容超出可用高度时仅中间内容区滚动。弹层使用可收缩的单列网格轨道，窄屏标签栏独立横向滚动，避免标题或按钮撑宽外框。阶段刻度只反映已保存状态；任务平台选择限于当前项目范围，同时保留任务已经关联的历史平台。保存、推进和上传均有同步忙碌锁，设置刷新不会覆盖未保存草稿。

新建任务的任务主责从设置中的已启用测试人员单选，任务支撑从测试人员多选，研发人员从开发人员多选，均支持按姓名搜索，不允许自由录入姓名。人员选择由共享 React `Select` 维护，使用浏览器顶层浮层避免被表单滚动容器裁剪；关闭的菜单不占布局、不接受焦点并从可访问树隐藏。设置新增或删除人员后刷新看板与候选项；仍有效的选择保留，已删除或停用的选择清除并提示。提交时按当前人员配置将选择转换为现有 API 使用的姓名字段，主责未选时阻止提交；任务卡片和详情统一使用“任务主责”“任务支撑”文案。

详情视图维护独立编辑草稿和分页状态，看板刷新不重建表单，不丢弃未保存输入或待上传文件。保存、推进及上传复用原管理 API；有未保存修改时先保存再推进，失败保留草稿，写入成功但列表刷新失败分别提示。关闭有未保存内容的详情时确认放弃，键盘焦点限制在弹窗内，关闭后恢复到对应任务。浏览器回归测试使用拦截的 HTTP 和本地 Chromium/Edge；未安装受支持浏览器的环境跳过浏览器用例，仍运行前端数据模型与 HTTP 边界测试。

当前已完成 3.1 智能周报、3.2 日报与发布报告，以及项目/平台设置迁移和旧代码清理。保留独立只读报告 HTML，用于分享与打印。项目与平台拖动分开校验作用域，排序读取最新完整集合，不用可见 DOM 充当数据；支持 Alt + 上/下方向键排序并保留焦点。平台写操作共用同步锁，确认保存后更新共享看板；刷新失败独立提示，下一次写入前先重新读取，不自动重放写入。项目改名后新增平台继续使用原平台存储组，防止误建重复项目。图标支持格式/大小校验、拖动和键盘裁剪、还原、删除与取消，保存期间禁止重复操作。文件选择共用 `FileInput`，任务附件和测试计划使用统一的 `FilePicker`，清空、重复选择和禁用状态保持一致。真实浏览器回归直接加载 Vite 产物，覆盖任务、人员、平台、周报、报告、主题、窄屏、失败恢复和确认框嵌套；测试不发送真实通知、不请求模型。

前端隔离开发使用 `npm run dev:management`：一个 Node 进程在 `127.0.0.1:8787` 提供 Vite 热更新与内存管理 API，不读取 `.env`、不连接生产数据库、不启动模型或通知。可用 `--snapshot=<本地看板 JSON>` 装载只读快照的内存副本；此入口只供开发，所有更改在内存中，重启即丢失；周报/日报服务不在该隔离入口装配。正常完整服务仍使用 `npm run dev`，其页面来自 `npm run build:frontend` 的构建结果。

流水线证据模块位于 [src/pipeline](src/pipeline)。同时配置 `PIPELINE_EVIDENCE_TOKEN`（至少 32 个非空白字符）和 `PIPELINE_EVIDENCE_PROJECTS`（逗号分隔的精确仓库路径）启用；配置加载要求 PostgreSQL 和 Redis，测试可注入内存实现。CI 向 `POST /api/v1/pipelines/evidence` 上报，使用 `Authorization: Bearer <token>`；该接口仅保存证据，返回 `stored: true`，不触发群通知。不需要 GitLab API 读取 Token。

接收契约 `schemaVersion=1`，字段见 [src/pipeline/evidence.ts](src/pipeline/evidence.ts)：repository、pipelineId、jobId、jobName、stage、commit、step、exitCode、occurredAt、excerpt、truncated，可选脚本位置、耗时及部署结果。未知退出码使用 null；错误片段最多 200 行 / 16 KiB，入库前再次脱敏。来源匹配要求仓库、流水线、Job、提交及 Job 名一致；同一 Job 的最终证据不可被重复上报改写。

原生失败 webhook 经 `pipelines.failures.accept` 持久保存。后台每秒扫描最多 100 条待处理记录，证据齐备即可处理；缺少证据时默认等 30 秒（`PIPELINE_EVIDENCE_WAIT_MS`，0–60000），超过期限使用原始失败信息。数据库使用每流水线 advisory lock 串行处理，HTTP 受理不等待模型。迟到证据只补充详情，不自动再发消息。入队失败保留冻结事件并在至少 5 秒后重试；已完成标记不跨天清空，重复 webhook 返回已保存事件 ID。

设置 `AI_PIPELINE_FAILURE_ENABLED=true` 并启用 AI 总开关后，有非空日志的失败 Job 可生成最多三条「AI 排查建议」。模型仅接收步骤、退出码、每 Job 最多 4000 字符的错误片段及部署结果，不接收凭据、提交人或原始 Job URL。生成与 QA/Web 共用摘要超时、引用校验和协议适配器；缺少日志、超时及无效回答不影响原始通知。结果先冻结、持久保存再发布原 `pipeline` 事件，通知仍到 AstraQA、不 @所有人。

流水线通知任务 ID 由规则、渠道和事件 ID 确定，入队确认失败时复用队列 Job；完成标记防止正常重启后的历史重发。模型调用与结果落库、数据库与 Redis、钉钉响应与投递记账各自不是跨系统原子事务，不能承诺外部投递严格 exactly-once。证据、完成标记当前保留在数据库，尚无自动清理策略。

部署状态是报告时间点的观测：只有激活/回滚报告确认成功才展示已启用/已恢复；缺少报告标记未知。激活后原稿登记失败可能发生在新版已启用之后。Git checkout 失败、Runner 失联及硬超时可能没有步骤日志，继续保留 GitLab 原始失败原因；`allow_failure` Job 不进入失败通知。

`POST /webhook` 按请求头识别 GitHub/GitLab Push、GitLab `Pipeline Hook` 和 `X-RelayHub-Event: release`。流水线仅通知失败；发布仅接受通过健康检查后的成功结果，版本为 `release-` 加 20 位十六进制字符，完整字段和校验见 [src/events/release.ts](src/events/release.ts)。发布通知使用带说明中心/发布记录入口的 ActionCard。

文档仓库的 Web、App、AI 是三个独立发布项目，通知均发往 AstraQA（`dingtalk`），不 @所有人。发布与审核事件携带 `group=web|app|ai`，与 `/<组>/`、`/<组>/admin/` 路径严格一致；过渡期可从这些固定路径识别项目，旧根路径仍按旧契约处理。旧单组发布事件标题分别为「Web 操作手册」「App 测试报告」「AI 测试报告」，成功卡片只说明本项目已上线及在线内容总量，不把总量写成新增量，不再声称其他项目同步更新。旧单组事件允许数量为 0，明确显示站点发布成功、暂无内容。成功按钮直接打开对应站点；审核结果按钮保留项目路径。原始摘要和业务记录仍完整保存。

发布成功支持 `pipelineId` 和 `publications`：同一流水线的一至三组发布合并成一张 ActionCard，按仓库和流水线去重，Job 重试不新增通知。各项包含 `group`、`version`、`url`、`documents`、`changeType`，类型为 `code`、`documents`、`mixed` 或 `deployment`；对应的 `codeSummary`、`documentSummary` 必须与类型一致。项目不能重复，链接须属于同一平台且与组匹配，汇总数量须等于各组之和。正文只展示本次实际变化，不展示文档存量、未变化的手册或测试报告，也不保留空分组。代码更新与 Z 盘文档更新分别展示，报告标题不得隐藏代码摘要；有代码变化的各组摘要相同时只显示一次。纯代码或部署更新使用服务名称，不以手册或报告更新命名。卡片固定两个独立按钮：单组直达对应项目（纯代码或部署更新显示「打开服务」），多组使用「打开内容中心」进入同源根路径的统一导航页，另一个按钮统一为「查看发布记录」。不同流水线仍各自通知，不按时间合并。先更新 RelayHub API/Worker，再启用调用方的新汇总 Job。

旧发布事件仍按仓库、项目、正文版本和代码提交去重，未分组事件保留原去重键，旧 App/AI 事件继续用 `reportTitles` 替代摘要。审核继续使用独立 `review_repository`，Web 为原仓库，App/AI 分别追加 `/app`、`/ai`，保留已有审核收据。GitLab 失败按实际失败的 `web_*`、`app_*`、`ai_*` Job 标明项目和校验/构建发布/通知环节，同一流水线多组失败汇总在一张卡片。`release_notify` 或旧通知 Job 单独失败时显示「上线通知未完成」，不能据此断言部署失败。审核同意不等同于发布成功。发布卡使用三级标题，保留“新版本已上线”、分隔线、发布人和分行的分支时间。原稿监听触发显示「AstraQA（自动发布）」，不把服务账号当作上传者；人工触发使用 GitLab 发起人。失败卡最多展示三处失败环节及简短诊断，同一 Job 有 AI 建议时隐藏原日志摘录；完整证据仍随事件持久化。

Web 手册发布的 `summary` 由文档项目比较本次正式清单与发布前保存的线上清单生成，统计新增、修改、移除，并附最多三份变更手册的真实名称，不使用最近一次程序提交标题。RelayHub 将首行概况（最多 80 个 Unicode 字符）和最多三条手册举例（每条最多 48 字）分行展示；`documents` 标为当前已发布总量，不代表本次修改数量。只更新程序且手册文件及标题未变时明确说明无变化；缺少可比清单时显示变更范围无法确认，不推断全部新增。摘要仍随发布事件保存，接口和去重规则保持不变。

Push 入库前移除提交中的 `added/modified/removed` 文件列表。Webhook 请求上限为 16 MiB，普通 API 为 1 MiB；同一提交的 Push、流水线失败和正式发布是独立事件。

测试运行经标准化后发布 `test_run`，由测试模块存档。质量门禁按失败数、错误数、通过率、耗时评估，取消的运行不能通过。输入模型见 [src/testing/types.ts](src/testing/types.ts)，完整 HTTP 示例见 [test/integration/test-management.test.ts](test/integration/test-management.test.ts)。

## HTTP 接口与能力入口

通知重试、取消、批量重试和两个 `preview-ai` HTTP 入口声明 `access=admin`，由 HTTP 层在读取请求正文前验证管理员登录会话。未登录返回 401、无权限返回 403、认证服务缺失或故障返回 503。能力注册表是进程内调用，不因 `read/action` 标签获得 HTTP 权限。测试上报与手册通知接入仍按各自接口的来源边界运行；流水线证据、发布制品、手册 AI 审核继续使用各自独立令牌。

平台登录由 `src/security` 提供，所有管理业务接口强制认证，不提供匿名开关、共享管理员令牌回退或认证故障放行。密码使用 scrypt 加盐；登录令牌为 256 位随机数，服务端只保存 SHA-256 摘要。Cookie 使用 HttpOnly、SameSite=Strict；HTTPS 环境配置 `AUTH_SECURE_COOKIE=true`。默认会话 12 小时，可用 `AUTH_SESSION_TTL_MS` 调整（5 分钟至 7 天）。请求每次读取用户角色和组权限，因此撤组或降权在下一次请求生效；退出撤销会话。登录按账号和 socket IP 限流，浏览器跨站写入会被拒绝，认证响应禁止缓存。

固定角色为 `super_admin`、`admin`、`member`。普通人员默认查看任务和报告；管理员可新建、删除任务、修改进度、人员及设置。只有超级管理员可创建账号、分组及分配角色。分组可以累加业务权限，但不能向普通人员提升任务新建、删除、进度、人员分配、项目管理或设置访问/编辑权限，也不能授予账号与分组管理权。智能周报需要 `weekly-report:read` 白名单；写回与连接修复另外需要 `weekly-report:operate`。超管拥有全部权限，管理员默认没有周报访问权限。权限受限的导航显示锁，直达路径仍由服务端鉴权；前端不发起未授权页面的数据请求。

上线前由管理员执行 [deploy/sql/auth.sql](deploy/sql/auth.sql) 一次性预置数据库表。应用不自动执行 DDL。仅在账号表为空时，`AUTH_BOOTSTRAP_USERNAME/AUTH_BOOTSTRAP_PASSWORD` 创建初始超管，已有账号不会被覆盖或额外补建。后续在设置页“账号与权限”创建账号、调整角色、编辑/删除分组和配置成员。初始密码至少 12 个字符；只存放在忽略的 `.env`。生产使用 PostgreSQL；内存模式仅用于本地开发和测试，重启不保留账号和会话。角色变更与分组保存使用事务锁，至少保留一名有效超管。

认证接口为 `/api/v1/auth/login`、`logout`、`me`；超管管理接口为 `/api/v1/auth/users`、`users/{id}/roles` 与 `/api/v1/auth/groups`、`groups/{id}`。任务删除会移除任务、附件及阶段记录，已生成的报告快照保留。

Webhook 根据来源选择认证：GitLab 使用 `WEBHOOK_GITLAB_TOKEN` 匹配 `X-Gitlab-Token`；GitHub 使用 `WEBHOOK_GITHUB_SECRET` 校验原始请求体的 `X-Hub-Signature-256` HMAC；发布事件使用 `WEBHOOK_RELEASE_TOKEN` Bearer。某来源未配置密钥时，仅允许 `WEBHOOK_TRUSTED_IPS` 中的精确 socket IP，默认只有回环地址；不信任 `X-Forwarded-For`。配置了来源密钥后，即使 IP 匹配也必须通过密钥验证，冲突来源头拒绝。生产旧调用方需明确列入来源 IP，切换密钥认证时先配置调用方。

| 接口                                                                                          | 用途                                                 |
|-----------------------------------------------------------------------------------------------|------------------------------------------------------|
| `GET /health`                                                                                 | HTTP 存活检查，不代表全部外部依赖正常                |
| `GET /deskflow/Version?currentVersion=...`                                                    | DeskFlow 语义版本更新检查，响应禁止缓存              |
| `GET /deskflow/downloads/:tag/:fileName`                                                      | 代理下载私有 GitLab Release 中声明的 DeskFlow ZIP    |
| `GET /api/v1/ai/status`                                                                       | AI 配置、默认/可用协议和当前并发；不请求模型         |
| `GET /api/v1/storage/status`                                                                  | PostgreSQL 就绪检查，仅 PostgreSQL 模式注册          |
| `POST /webhook`                                                                               | Git/CI/发布事件接入                                  |
| `GET /api/v1/pipelines/status`                                                                | 证据接入配置、待处理数量与 AI 摘要开关，不请求模型   |
| `POST /api/v1/pipelines/evidence`                                                             | Bearer 鉴权，接收 CI 证据，仅保存、不通知            |
| `GET /api/v1/pipelines/evidence?repository=...&pipelineId=...`                                | 同一 Bearer 鉴权，查询证据、冻结结果与完成标记       |
| `POST /api/v1/publication-reviews`、`POST /api/v1/publication-reviews/preview`                | 文档审核通知接入、只读消息预览                       |
| `GET /api/v1/publication-reviews/status`                                                      | 审核通知开关、渠道和各项目配置范围                     |
| `POST /api/v1/publication-reviews/delivery` | 独立审核令牌鉴权，查询最终投递或取消旧待审提醒 |
| `POST /api/v1/publication-reviews/assess`                                                    | 独立令牌鉴权的 AI 审核与删除摘要，不发送通知          |
| `GET /api/v1/events`                                                                          | 按类型、来源、仓库、数量查询事件                     |
| `GET /api/v1/notifications/queue`                                                             | 队列状态、Worker 数量与作业计数                      |
| `GET /api/v1/notifications/tasks/{id}`                                                        | 任务状态与投递明细                                   |
| `GET /api/v1/runtime` | 当前镜像的发布版本和已装配模块 |
| `GET /api/v1/notifications/failures`、`GET /api/v1/notifications/metrics`                     | 失败任务与累计指标                                   |
| `POST /api/v1/notifications/tasks/{id}/retry`、`POST /api/v1/notifications/tasks/{id}/cancel` | 重试、取消任务                                       |
| `POST /api/v1/notifications/failures/retry`                                                   | 批量重试失败任务                                     |
| `POST /api/v1/test-runs`、`GET /api/v1/test-runs`                                             | 上报、筛选测试运行                                   |
| `GET /api/v1/test-runs/{id}`、`POST /api/v1/test-runs/{id}/quality-gate`                      | 运行明细、质量门禁                                   |
| `GET /api/v1/management/board`、`GET /management`                                  | 测试管理平台看板与页面                               |
| `POST /api/v1/management/projects`、`POST /api/v1/management/tasks`                | 创建项目集与测试任务                        |
| `PATCH /api/v1/management/projects/{id}`                                            | 修改项目名称或上传、替换、移除项目 LOGO     |
| `PATCH /api/v1/management/tasks/{id}`、`POST /api/v1/management/tasks/{id}/advance` | 编辑状态/阶段、推进阶段 |
| `GET /api/v1/test-reports/rules`、`PUT /api/v1/test-reports/rules/{id}` | 查询、更新发布前报告规则集 |
| `POST /api/v1/test-reports`、`GET /api/v1/test-reports/{id}` | 生成、查询冻结测试报告 |
| `GET /api/v1/test-reports/{id}/page`、`GET /api/v1/test-reports/{id}/download?format=pdf` | HTML 报告和 PDF/DOCX/Markdown 下载（format=pdf/docx/md，默认 PDF） |
| `GET /api/v1/reports/qa/status`、`GET /api/v1/reports/qa/preview`                             | 日报调度状态、只读预览                               |
| `GET /api/v1/reports/qa/recent`、`GET /reports/qa`                                         | 最近七天项目日报 API、只读 HTML / 打印页             |
| `GET /api/v1/reports/qa/history`                                                          | 冻结日报归档与日期对比 API                           |
| `GET /api/v1/sync/web-tasks/status`、`GET /api/v1/sync/web-tasks/preview`                     | Web任务同步状态、只读预览                            |
| `POST /api/v1/reports/qa/preview-ai`、`POST /api/v1/sync/web-tasks/preview-ai`                | 显式生成 AI 预览，可能产生模型费用；不发送、不写基线 |

具体能力在各模块 `module.ts` 注册，包括 `audit.events.query`、`notifications.*`、`tests.runs.*`、`tests.quality-gate.evaluate`、`reports.qa.*`、`sync.web-tasks.*`、`ai.status` 和 `ai.text.generate`。能力可包含没有对应 HTTP 路由的操作，例如 `tests.runs.summary`、`ai.text.generate`；不要根据能力名称推测 URL。AI 生成标记为 `action`，显式调用可能产生模型费用。

## 配置与运行

完整变量与开发默认值见 [.env.example](.env.example)。npm 启动命令自动加载 `.env`，系统环境变量优先；Compose 的 `environment` 又覆盖对应容器配置。

| 配置组             | 关键变量                                                                                                           |
|--------------------|--------------------------------------------------------------------------------------------------------------------|
| 平台登录 | `AUTH_BOOTSTRAP_USERNAME/PASSWORD` 仅用于空库初始超管；`AUTH_SESSION_TTL_MS`、`AUTH_COOKIE_NAME`、`AUTH_SECURE_COOKIE` 配置会话 |
| Webhook 来源 | `WEBHOOK_GITLAB_TOKEN`、`WEBHOOK_GITHUB_SECRET`、`WEBHOOK_RELEASE_TOKEN`、`WEBHOOK_TRUSTED_IPS` |
| 发布制品 API | `RELEASE_UPLOAD_TOKEN`、`RELEASE_READ_TOKEN`，分别授权上传与读取；不会回退到管理令牌或 Webhook 令牌 |
| 通知恢复 | `NOTIFICATION_RECOVERY_INTERVAL_MS`，默认 30000 |
| 发布标识 | `RELAYHUB_RELEASE_ID`，由部署镜像注入；通过 `/api/v1/runtime` 查询 |
| HTTP / 投递超时    | `APP_HOST`、`APP_PORT`、`DELIVERY_TIMEOUT_MS`                                                                      |
| DeskFlow 更新      | `DESKFLOW_GITLAB_BASE_URL`、`DESKFLOW_GITLAB_PROJECT`、`DESKFLOW_GITLAB_TOKEN`、`DESKFLOW_PUBLIC_BASE_URL`、`DESKFLOW_GITLAB_TIMEOUT_MS` |
| AI 连接与协议      | `AI_ENABLED`、`AI_PROVIDER=openai-compatible`、`AI_API_STYLE`、`AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL`             |
| AI 生成限制        | `AI_REASONING_EFFORT`、`AI_TIMEOUT_MS`、`AI_MAX_OUTPUT_TOKENS`、`AI_MAX_INPUT_CHARS`、`AI_MAX_CONCURRENT_REQUESTS` |
| AI 通知摘要        | `AI_QA_DIGEST_ENABLED`、`AI_WEB_TASKS_ENABLED`、`AI_PIPELINE_FAILURE_ENABLED`、`AI_ZENTAO_BUG_SUMMARY_ENABLED`、`AI_SUMMARY_TIMEOUT_MS`，默认关闭 |
| 流水线证据         | `PIPELINE_EVIDENCE_TOKEN`、`PIPELINE_EVIDENCE_PROJECTS`、`PIPELINE_EVIDENCE_WAIT_MS`                               |
| AstraQA 主机器人   | `ASTRA_QA_ACCESS_TOKEN`、`ASTRA_QA_SECRET`                                                                         |
| AstraQA App 机器人 | `ASTRA_QA_APP_ACCESS_TOKEN`、`ASTRA_QA_APP_SECRET`，成对配置                                                       |
| AstraQA Web 机器人 | `ASTRA_QA_WEB_ACCESS_TOKEN`、`ASTRA_QA_WEB_SECRET`，成对配置                                                       |
| 文档审核通知       | Web 使用审核令牌与仓库范围；App/AI 各用独立的投递令牌与仓库范围，三组均不 @个人 |
| App/AI 审核投递查询 | `PUBLICATION_REVIEW_APP_DELIVERY_TOKEN/REPOSITORY`、`PUBLICATION_REVIEW_AI_DELIVERY_TOKEN/REPOSITORY`；每组 token 与仓库成对配置，凭据及范围必须独立，只能查询/取消本组待审提醒，不授予模型审批权限 |
| 文档 AI 审核       | Web：`PUBLICATION_REVIEW_AI_TOKEN`、`PUBLICATION_REVIEW_AI_REPOSITORY`；App/AI：各自 `ASSESSMENT_TOKEN`，仓库沿用本组 `DELIVERY_REPOSITORY`；复用通用 AI 连接                       |
| 持久化             | `STORAGE_DRIVER=postgres`、`DATABASE_URL`；Compose 使用 `POSTGRES_PASSWORD`                                        |
| 通知队列           | `NOTIFICATION_QUEUE_DRIVER=redis`、`REDIS_URL`、`NOTIFICATION_QUEUE_NAME`、尝试次数/退避/并发变量                  |
| Web任务            | `DINGTALK_AI_TABLE_MCP_URL`、`WEB_TASK_SYNC_ENABLED`                                                               |
| QA 日报            | `QA_REPORT_ENABLED`、`WEB_QA_REPORT_ENABLED`、`QA_REPORT_PUBLIC_URL`、`ZENTAO_PRODUCTS`、`ZENTAO_WEB_PRODUCTS` |
| 禅道数据源         | `ZENTAO_BASE_URL`、`ZENTAO_ACCOUNT`/`ZENTAO_PASSWORD` 或 `ZENTAO_TOKEN`                                            |
| 日历               | `QA_REPORT_CALENDAR_FILE`、`QA_REPORT_CALENDAR_CACHE_DIR`                                                          |

MCP URL 包含 `key` 凭据，只存入 `.env`，不要记录完整地址。Web任务启用要求 PostgreSQL、Redis 与 Web 机器人凭据；缺少凭据不回退到主机器人。API 与 Worker 均通过 `.env` 注册独立的 `dingtalk-astra-qa-web` 渠道。任一 QA 日报启用都要求 PostgreSQL、Redis、对应机器人凭据和可访问的 `QA_REPORT_PUBLIC_URL`（纯 HTTP(S) origin，无路径、查询参数或凭据）。关闭调度开关后，数据源配置完整时仍可预览；预览通过 `profile=web` 选择 Web，默认 App。

AI 默认地址为 `https://dashscope.aliyuncs.com/compatible-mode/v1`，模型为 `qwen3.8-max`。`AI_BASE_URL` 只填写 HTTPS API 根路径，不带 `/responses` 或 `/chat/completions`，不允许 URL 凭据、查询参数或 fragment。`.env.example` 对此模型设置 `AI_REASONING_EFFORT=none`，留空时不发送推理强度参数；切换模型/供应商前需确认其参数支持。AI 密钥只放 `.env` 或部署环境，部署时使用本地 `.env` 同步服务器配置。

本地复制 `.env.example` 后默认监听 `127.0.0.1:8000`；直接使用代码缺省配置时监听地址为 `0.0.0.0`。生产 Compose 只将 API 的 8000 端口绑定到服务器回环地址，由主机 Nginx 在 80/443 端口代理公开访问，用户 URL 不再包含 `:8000`。内存模式数据在进程退出后丢失；Redis 通知队列必须与 PostgreSQL 持久化同时启用。使用 Redis 时另启动 `npm run dev:worker`；构建后对应命令为 `npm start` 和 `npm run start:worker`。

## 部署与排查

Windows 入口为 [deploy.bat](deploy.bat)，目标为 `root@192.168.2.82:2033:/service/relayhub`。脚本依赖 SSH、SCP、tar，将归档解压到独立暂存目录并调用 [deploy/remote-deploy.sh](deploy/remote-deploy.sh)。API 只绑定服务器回环地址；主机 Nginx 使用 [deploy/nginx/relayhub.conf](deploy/nginx/relayhub.conf) 在 80 端口代理到 `127.0.0.1:8000`，配置 TLS 后可再提供 443。部署前由发布流程运行完整 `npm run verify`。

```powershell
# 更新现有服务，使用本地配置同步服务器；新增变量需事先补齐。
.\deploy.bat
```

部署始终使用本地 `.env` 并覆盖服务器现有配置；先暂存、构建带版本的镜像并验证候选配置，通过后才替换线上文件。发布 ID 包含提交号、未提交状态标记和本次部署标识，写入镜像环境与标签。

远端以 `flock` 防止同时部署，使用受限权限的 `.deployments/<releaseId>/` 保存上一版运行文件与配置、发布清单；清单只记录版本、镜像、配置 SHA-256 和时间。只重建 API/Worker，按需启动数据服务。验收校验预期版本、数据库、队列、通知 Worker、恢复器和启用的 QA/Web任务/流水线模块。失败时一起恢复上一镜像、`.env` 和 Compose 配置，并再次检查基础健康；数据库结构不由部署自动创建或变更，结构调整需由运维在服务器数据库执行并完成数据校验。

```bash
cd /service/relayhub
docker compose ps
docker compose logs --tail=100 api worker
curl http://127.0.0.1:8000/api/v1/sync/web-tasks/status
curl http://127.0.0.1:8000/api/v1/reports/qa/status
curl http://127.0.0.1:8000/api/v1/notifications/queue
```

Web任务未收到消息时，依次检查：`initialized` 和 `lastScannedAt` 是否正常、预览是否存在新增/变化、`pendingBatches` 是否积压、通知任务是否入队、最终投递是否成功。首次基线中的历史记录不会自动补发；没有变化时也不会定时发送空通知。

日报检查 `products`、`scheduler.state`、日历年份与发送窗口；`running` 状态会校验队列是否暂停及采集 Worker 是否存活。通知最终失败日志为 `notification.dead-letter`，中间失败为 `notification.job.failed`；MCP 同步错误为 `web-task-sync.error`。

## 验证与扩展

`npm run verify` 依次执行源码、测试和前端类型检查、前端构建、覆盖率测试（含构建产物的浏览器回归）和完整生产构建；覆盖率门槛为行 85%、分支 75%、函数 90%。测试按 `unit`、`integration`、`architecture` 分层，覆盖范围和排除项以 `package.json` 为准。

新增业务域实现独立模块，通过事件、能力与 HTTP 契约接入；新增通知渠道实现 `NotificationChannel`。扩展时保留生命周期清理、持久化去重、失败恢复和只读预览边界。架构测试校验通知基础设施不依赖业务模块、业务模块不导入钉钉发送或渲染。

真实服务测试通过 `RELAYHUB_TEST_DATABASE_URL` 和 `RELAYHUB_TEST_REDIS_URL` 显式指定测试连接后运行 `npm run test:services`，自动建立独立 PostgreSQL schema 和唯一 Redis 队列，使用模拟通知渠道，结束后仅清理本次测试数据；未设置连接时该测试跳过。部署脚本测试使用模拟 Docker 命令验证构建失败与健康失败后的配置/镜像恢复。未来对外 MCP Server 与权限治理应围绕现有能力注册表增加适配，不把业务规则搬到传输层。
