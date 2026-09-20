# RelayHub

RelayHub 是面向 AI Agent 的研发事件与能力中枢。它统一接入代码、CI、测试、发布和运维事件，将业务能力注册为可发现、可审计的工具，再通过 API、MCP Server、Cloud Skill 和 ChatOps 提供给人或 Agent 使用。

通知中心是首个落地模块，不是 RelayHub 的整体边界。测试管理、发布管理、研发知识、自动化工作流、审计与统计都以平级模块接入同一个运行时。

## 整体架构

```mermaid
flowchart LR
    subgraph Sources[事件来源]
        Git[GitHub / GitLab]
        CI[CI / 测试平台]
        Ops[监控 / 工单 / 运维系统]
    end

    subgraph EventPlane[事件平面]
        Ingress[Webhook / API / Connector]
        Normalize[事件标准化]
        Bus[事件总线 / 消息队列]
    end

    subgraph Modules[业务能力模块]
        Notify[通知中心]
        Tests[测试管理]
        Releases[发布管理]
        Knowledge[研发知识库]
        Workflow[自动化工作流]
        Audit[审计与统计]
    end

    subgraph AILayer[AI 接入层]
        Registry[能力注册表]
        API[Agent API]
        MCP[MCP Server]
        Skills[Cloud Skills]
        Agents[AI Agent / ChatOps]
    end

    Sources --> Ingress --> Normalize --> Bus
    Bus --> Notify
    Bus --> Tests
    Bus --> Releases
    Bus --> Knowledge
    Bus --> Workflow
    Bus --> Audit
    Notify <--> Registry
    Tests <--> Registry
    Releases <--> Registry
    Knowledge <--> Registry
    Workflow <--> Registry
    Audit <--> Registry
    Agents --> Skills --> MCP --> Registry
    Agents --> MCP
    Agents --> API --> Registry
```

### 核心分层

- **接入层**：接收 Webhook、HTTP API、CI 回调和外部 Connector 数据。
- **事件平面**：把不同来源转换为统一 `DomainEvent`，通过事件总线分发给所有业务模块。持久化队列可以替换当前进程内实现。
- **核心运行时**：负责模块注册、生命周期、事件总线和能力注册表，不依赖任何具体业务模块。
- **业务模块**：通知、测试、发布、知识、工作流和审计是平级模块，可以订阅事件，也可以注册供外部调用的能力。
- **AI 接入层**：API 和 MCP Server 将能力注册表暴露为结构化工具；Cloud Skill 组合工具、提示词、规则和组织流程；Agent 负责理解意图与编排。
- **治理层**：统一处理身份、权限、审批、幂等、审计、模型评测、成本和敏感数据边界。

## AI 能力模型

RelayHub 将确定性业务逻辑放在模块和能力中，将自然语言理解与任务编排交给 Agent。Agent 不直接操作数据库、消息队列或第三方密钥。

每项能力包含稳定名称、用途、读写属性和 JSON Schema。例如：

```text
notifications.preview-push        预览 Push 通知
notifications.channels.list       查询通知渠道
notifications.queue.status        查询队列、Worker 和任务数量
notifications.tasks.get           查询通知任务和历次投递
notifications.failures.list       查询最终失败任务
notifications.tasks.retry         重试单个失败任务
notifications.tasks.cancel        取消通知任务
notifications.failures.retry      批量重试失败任务
notifications.metrics             查询通知投递指标
tests.runs.ingest                 接入 CI 测试运行
tests.runs.get                    查询单次测试运行
tests.runs.query                  筛选测试运行
tests.runs.summary                汇总通过率与失败情况
tests.quality-gate.evaluate       执行确定性质量门禁
releases.readiness.evaluate       评估发布就绪度
knowledge.search                  搜索研发知识
audit.events.query                查询操作与事件轨迹
```

MCP Server 负责把这些能力转换为 Agent 可调用的工具，并执行鉴权、参数校验和审计。Cloud Skill 则表达更高层的组织流程，例如“分析 CI 失败并通知负责人”“生成发布说明并发起审批”“根据代码变更推荐测试范围”。

## 业务模块

| 模块         | 职责                                         | 当前状态                   |
|--------------|----------------------------------------------|----------------------------|
| 事件接入     | Webhook/API/CI 接入、标准化、幂等            | GitHub/GitLab Push 已实现  |
| 通知中心     | 规则、模板、任务、队列、渠道、去重、投递状态 | 钉钉、Redis、失败管理已实现 |
| 测试管理     | 测试运行、套件/用例结果、统计、质量门禁      | PostgreSQL 仓储与 API 已实现 |
| 发布管理     | 版本、变更、审批、发布检查、回滚             | 规划中                     |
| 研发知识库   | 代码、文档、测试、发布和故障知识检索         | 规划中                     |
| 自动化工作流 | 事件触发、Agent 编排、人工审批、补偿动作     | 规划中                     |
| 审计与统计   | 事件轨迹、工具调用、投递指标、质量趋势       | 事件审计与投递指标已实现   |
| MCP Server   | 能力发现、工具调用、鉴权和审计适配           | 规划中                     |
| Cloud Skills | 可复用的诊断、测试、发布和通知流程           | 规划中                     |

## 当前实现

```text
GitHub / GitLab Push -> Webhook -> DomainEvent -> RelayRuntime / EventBus -> PostgreSQL
                                                   |-> notifications
                                                   |      -> NotificationTask
                                                   |      -> Redis / BullMQ
                                                   |      -> Notification Worker
                                                   |      -> PostgreSQL 任务 / 投递明细
                                                   |      -> NotificationCenter
                                                   |      -> DingTalkChannel
                                                   |
CI Test Run --------> HTTP API -> test_run --------|-> test-management
                                                          -> TestRunRepository
                                                          -> PostgreSQL
                                                          -> 查询 / 汇总 / 质量门禁
```

Compose 环境中的通知使用 Redis/BullMQ 异步投递：Redis 确认入队后 Webhook 返回 `202`，独立 Worker 负责调用钉钉。投递失败默认最多尝试五次并使用指数退避，最终失败的任务保留七天；成功任务保留一天。同一 Push 默认在五分钟内通过 Redis 去重。Redis 开启 AOF 并每秒刷盘，队列数据和去重状态可以跨进程重启恢复。本地不配置 Redis 时仍可使用内联队列。

生产 Compose 使用 PostgreSQL 保存领域事件、通知任务、每次投递结果和 CI 测试运行。API 与 Worker 启动时使用 PostgreSQL advisory lock 自动创建或升级表结构，两个进程可以并行启动。`GET /api/v1/storage/status` 用于检查数据库连通性。

当前内网宿主机使用 CentOS 7 的 3.10 内核，Compose 仅为 PostgreSQL 容器关闭 seccomp 系统调用过滤，以兼容新版镜像的 `initdb`；PostgreSQL 不发布宿主机端口，仍只在 Compose 内部网络提供服务。

队列状态可通过 `GET /api/v1/notifications/queue` 或能力 `notifications.queue.status` 查询，返回 Worker 数量以及等待、执行中、延迟、完成和失败任务数量。

失败任务管理提供：

- `GET /api/v1/notifications/failures`：按渠道查询已耗尽自动重试的任务。
- `GET /api/v1/notifications/tasks/{id}`：查询任务、当前状态和历次投递明细。
- `POST /api/v1/notifications/tasks/{id}/retry`：将单个失败任务重新放回 BullMQ。
- `POST /api/v1/notifications/tasks/{id}/cancel`：移除可取消的队列任务并记录取消状态。
- `POST /api/v1/notifications/failures/retry`：按 `channel` 和 `limit` 批量重试。
- `GET /api/v1/notifications/metrics`：查询累计任务状态指标。

每次失败都会输出 `notification.job.failed` 结构化日志；达到最大次数时输出 `notification.dead-letter`，其中包含任务、渠道、尝试次数和错误，可由现有日志平台直接配置最终失败告警。

测试管理当前提供：

- `POST /api/v1/test-runs`：接入一条标准化 CI 测试运行。
- `GET /api/v1/test-runs`：按 `project`、`repository`、`branch`、`status` 和 `limit` 查询。
- `GET /api/v1/test-runs/{id}`：读取单次测试运行及其套件、用例和统计。
- `POST /api/v1/test-runs/{id}/quality-gate`：按失败数、错误数、通过率和耗时执行质量门禁。

测试运行使用 `source + project + externalId` 作为幂等标识。生产环境写入 PostgreSQL，本地 `STORAGE_DRIVER=memory` 时使用内存仓储。CI 接入示例：

```json
{
  "externalId": "pipeline-42",
  "project": "relayhub",
  "source": "jenkins",
  "repository": "relayhub",
  "branch": "main",
  "commit": "abcdef12",
  "startedAt": "2026-01-01T00:00:00Z",
  "completedAt": "2026-01-01T00:00:02Z",
  "suites": [
    {
      "name": "unit",
      "cases": [
        { "name": "formats push", "status": "passed", "durationMs": 120 }
      ]
    }
  ]
}
```

代码边界：

- `src/core`：模块契约、能力注册表和服务运行时。
- `src/events`：标准事件模型、事件标准化和事件总线。
- `src/storage`：PostgreSQL 连接、生命周期与数据库结构迁移。
- `src/notifications`：通知业务模块、规则、任务、队列和渠道适配器。
- `src/testing`：测试运行模型、标准化、仓储、统计、质量门禁、能力和 HTTP 接入。
- `src/server.ts`：HTTP 接入层。
- `src/application.ts`：应用装配入口，只负责选择启用哪些模块。

新增业务域时实现 `RelayModule`，通过上下文订阅事件并注册能力。新增通知渠道时实现 `NotificationChannel`。MCP、API 和 Cloud Skill 面向能力注册表开发，不依赖模块内部实现。

## 演进路线

1. 建立身份、项目、权限、审批和统一审计模型。
2. 实现 MCP Server，将能力注册表发布为带 Schema 的工具。
3. 为测试管理增加 JUnit/覆盖率适配器，并实现发布管理模块与发布门禁。
4. 建设研发知识索引和检索能力，为诊断、测试推荐和发布评估提供上下文。
5. 发布 Cloud Skills，沉淀 CI 诊断、测试选择、发布检查、通知摘要和故障复盘流程。
6. 增加模型评测、提示词版本、调用成本、执行回放和风险控制。

## 本地配置

需要 Node.js 24 或更高版本和 npm。首次初始化：

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm run dev
```

开发和生产 npm 启动命令会自动加载根目录 `.env`，已有系统环境变量优先。默认监听 `127.0.0.1:8000`，使用内存仓储和内联队列，无需 Redis、PostgreSQL 或独立 Worker；内存数据在进程退出后清空。

`.env.example` 中的钉钉凭据是占位值，仅用于本地启动和 API 开发。发送实际通知前，在 `.env` 中填写真实的 `ASTRA_QA_ACCESS_TOKEN` 和 `ASTRA_QA_SECRET`。`.env` 已被 Git 忽略。

服务启动后，可在另一终端验证：

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health
Invoke-RestMethod http://127.0.0.1:8000/api/v1/notifications/queue
```

需要 Redis 队列时，将 `NOTIFICATION_QUEUE_DRIVER` 改为 `redis`，配置 `REDIS_URL`，并额外运行 `npm run dev:worker`。需要持久化存储时，将 `STORAGE_DRIVER` 改为 `postgres` 并配置 `DATABASE_URL`。这两种模式需先准备对应服务。

## 运行与部署

App QA 工作日日报通过禅道 API v2 查询 NEEWER Studio（19）、NEEWER Control Center（21）、NEEWER Home（18）和 NEEWER Teleprompter（23），每个工作日北京时间 17:30 合并发送至 Astra QA App 群，并 @所有人。日报展示各产品的待修复、待回归、当日新增/解决/关闭数量，全群合计最多 3 条重点问题。产品名与 Bug 编号可点击进入禅道。模板使用 Markdown 和少量 emoji。

本地 `.env` 配置项如下，真实凭据只放在被 Git 忽略的 `.env` 中：

```dotenv
ASTRA_QA_APP_ACCESS_TOKEN=实际机器人token
ASTRA_QA_APP_SECRET=实际机器人secret
ZENTAO_BASE_URL=http://192.168.2.246/zentao/
ZENTAO_ACCOUNT=实际禅道账号
ZENTAO_PASSWORD=实际禅道密码
ZENTAO_PRODUCTS=19,21,18,23
QA_REPORT_ENABLED=false
```

配置账号密码时，每次采集都会通过 `POST /api.php/v2/users/login` 获取新 Token，避免定时任务依赖已过期的会话。也可仅设置 `ZENTAO_TOKEN`。产品支持逗号分隔的 ID 或完整名称，名称必须唯一匹配；上面的 ID 是已核对的本实例范围，不包含 Home AI、Studio AI 或 Studio Tablet。

`GET /api/v1/reports/qa/preview` 返回实时统计和将发送的 Markdown，预览不会发消息。`GET /api/v1/reports/qa/status` 返回配置范围、日历年份与调度状态。对应能力为 `reports.qa.preview` 和 `reports.qa.status`。

待修复指 `active`；待回归指 `resolved` 且解决方案为 `fixed`。今日变化以北京时间当天 00:00 至采集时间为区间，依据记录上的创建、最近解决和关闭时间统计，不代表完整状态流转次数，三项不能相加作为处理总数。17:30 后的变化会反映在下次当前状态中，但不计入下个自然日的“今日变化”。重点问题从当前待修复中选择，优先 P1、未指派、创建满 7 天仍未解决的问题；年龄表示创建至今的天数。所有页面拉取完成后再统计和截取重点。

自动发送需要 Redis。生产 Compose 已提供 Redis 和通知 Worker；启用时将部署环境的 `QA_REPORT_ENABLED` 设为 `true`，部署或重启 API 与 Worker。API 进程维护独立的 BullMQ 日报采集队列，采集结果发布 `qa_digest` 事件，再由现有通知队列投递到 `dingtalk-astra-qa-app` 渠道；Git/CI 通知继续使用 `dingtalk` 渠道。未启用时仍可预览。运行 `deploy.bat --use-server-env` 会保留服务器配置，需事先在服务器 `.env` 配齐新增变量。

日报的 Redis 连接、调度注册和日历预热在后台启动，不阻塞 HTTP 监听；Redis 故障期间健康检查、测试管理等独立接口仍可使用，依赖 Redis 的通知投递仍会报告失败。连接由 BullMQ 自动恢复，注册失败以 1–30 秒指数退避重试。`reports.qa.status` 的 `scheduler.state` 区分 `disabled`、`starting`、`retrying`、`running`、`degraded`、`stopping` 和 `stopped`；`running` 会核对队列是否暂停、Worker 是否存在，查询等待上限为 3 秒。停机取消尚未完成的连接和重试，已开始的采集先处理完，再关闭下游通知和存储模块。

采集失败最多尝试 3 次；最终失败发送简短的失败提示，不把缺失数据显示为零。生成的消息复用现有钉钉投递重试和任务记录，相同产品范围、日期在 24 小时内去重。API 重启时可在当天 17:30–19:30 补采，过期采集及通知都会跳过，避免隔日或假期补发旧日报。钉钉接口超时但实际已接收的情况仍可能导致重试重复，不能保证外部投递严格恰好一次。

工作日日历在启动及每天调度时自动同步当年和次年安排，数据来自[holiday-cn](https://github.com/NateScarlet/holiday-cn)，该项目每日抓取国务院公告并提供带官方文件来源的年度 JSON。新年份公布并进入数据源后自动接入，无需修改代码或重新部署。次年公告可能调整本年 12 月，判断时合并两年的安排。普通周末及放假区间跳过，周末补班照常发送。

日历校验年度、政府文件来源、七个节日是否完整、日期与调休冲突；未公布的空文件不算有效日历。有效数据按年缓存在本地，最长 24 小时检查更新，数据源故障时继续使用已验证缓存。生产 Compose 使用 `calendar_data` 持久卷保存缓存；本地默认 `.artifacts/calendars`，可通过 `QA_REPORT_CALENDAR_CACHE_DIR` 设置目录。代码内保留已核对的 2026 年安排作为首次离线启动的备用数据。若某年的安排尚未公布且没有有效缓存，该年的发送暂停并输出错误，调度器保持运行并在后续任务中重新获取，不会猜测调休日期。`reports.qa.status` 可查看已缓存年份和同步错误。

如需使用公司维护的日历，可设置 `QA_REPORT_CALENDAR_FILE` 指向完整 JSON（包含 `years`、`holidays`、`workdays` 数组；日期格式 `YYYY-MM-DD`）。自定义文件会替代自动数据源，每次判断重新读取；容器中使用时需挂载该文件。

消息 @所有人使用钉钉 Markdown 的 `at.isAtAll=true`，参见[钉钉消息接口](https://dingtalk.apifox.cn/api-140275634)。采集接口移植自 Craft 的 `scripts/zentao.py`，保留分页、去重和过滤行为，增加完整时间字段及登录刷新；钉钉发送复用本项目现有实现，运行容器无需额外安装 Python。

本地检查和构建后启动：

```powershell
npm run verify
npm start
```

部署到内网服务器：

```powershell
.\deploy.bat
```

默认部署目标为 `root@192.168.2.82:2033:/service/relayhub`。

部署脚本会启动四个 Compose 服务：`api`、`worker`、`redis` 和 `postgres`。生产 Compose 会覆盖队列驱动、Redis 地址和存储驱动；`POSTGRES_PASSWORD` 可以在 `.env` 中覆盖。常用观测命令：

```bash
docker compose ps
docker compose logs -f api worker redis postgres
curl http://127.0.0.1:8000/api/v1/notifications/queue
curl http://127.0.0.1:8000/api/v1/storage/status
curl http://127.0.0.1:8000/api/v1/notifications/failures
```

```text
Webhook: http://192.168.2.82:8000/webhook
Health:  http://192.168.2.82:8000/health
```

GitHub 选择 Push 事件，GitLab 选择 Push events。当前服务不验证 Webhook 调用方身份，只应部署在可信内网；身份验证与权限治理属于下一阶段基础设施。

## Web任务自动同步

通过钉钉 AI 表格 MCP 读取「智能信息化部项目进度管理 / Web任务管理」，不调用大模型。API 每 5 分钟轮询一次，通知发至主机器人 **AstraQA**（`dingtalk` 渠道），不 @所有人。

```dotenv
DINGTALK_AI_TABLE_MCP_URL="https://mcp-gw.dingtalk.com/server/你的服务ID?key=你的密钥"
WEB_TASK_SYNC_ENABLED=true
```

密钥只放在 `.env`，不提交到 Git。启用必须使用 PostgreSQL 和 Redis；生产 Compose 已配置两者。本地使用内存存储时保持 `WEB_TASK_SYNC_ENABLED=false`，仍可查询预览。

首次成功读完全部分页只建立基线，不发送历史任务。此后检测新增记录，以及任务名称、需求内容、状态、所属系统、需求方、产品和开发人员的变化。通知展示当前内容和三类人员姓名；更新通知额外标出变更字段。人员姓名通过 `search_entities` 查询，并用企业 ID 和人员 ID 精确匹配，不能确认姓名时显示「姓名不可见（详见任务表）」。表格的「人员」字段对应开发人员；多人字段全部读取。

任务字段指纹和待入队事件保存在 PostgreSQL 的 `web_task_sync_state` 中，不跨天清零。删除记录保留其指纹，重新出现且内容相同时不重复通知；删除本身不发消息。无效游标、分页中断或人员查询失败不会推进同步进度。相同人员字段仅顺序变化或姓名展示变化不触发更新。五分钟内的多次修改以轮询时的最终内容为准。

每轮任务合并发送，超过 5 项拆分，过长需求内容截取摘要并附原表链接。发送复用通知队列和失败重试；同步事件在入队成功前留在持久待发列表中，重试使用原事件 ID。记录/字段指纹持久去重，队列另有 30 天的事件重放去重窗口。钉钉机器人不提供端到端幂等保证，远端接收成功但网络响应丢失时，投递重试仍可能重复。

只读检查接口：

```text
GET /api/v1/sync/web-tasks/status
GET /api/v1/sync/web-tasks/preview
```

`status` 返回启用状态、五分钟轮询间隔、已登记任务数、待入队批次数、最近完整扫描时间、下次轮询时间和错误，不包含 MCP 地址或密钥。`preview` 不发送消息、不建立或更改基线；未建立基线时提供前 5 项的样例，已建立基线时预览新增和变化项。对应能力名为 `sync.web-tasks.status` 和 `sync.web-tasks.preview`。

部署沿用 `deploy.bat`。使用 `deploy.bat --use-server-env` 时，需先在服务器 `.env` 补入上述两项。部署后确认 `initialized=true`、`knownTasks` 符合表格记录数，且 `lastScannedAt` 持续更新；队列和 Worker 状态见 `/api/v1/notifications/queue`。

## 工程测试体系

测试按职责分层：

- `test/unit`：纯函数、标准化、规则和领域服务。
- `test/integration`：HTTP、模块能力、仓储和跨组件流程。
- `test/architecture`：模块隔离、能力注册与运行时生命周期约束。
- `test/helpers`：共享测试数据构造器，不包含测试用例。

常用命令：

```powershell
npm run test:unit
npm run test:integration
npm run test:architecture
npm run typecheck:test
npm run test:coverage
npm run verify
```

`npm run verify` 依次检查源码类型、测试代码类型、测试与覆盖率、生产构建。覆盖率最低门槛为行 85%、分支 75%、函数 90%。内网 Jenkins 或其他 CI 流水线直接执行 `npm ci` 和 `npm run verify` 即可复用同一质量门禁。


## NEEWER 发布通知

`POST /webhook` 支持 `X-RelayHub-Event: release` 请求头，用于接收已经通过健康检查的正式发布结果。请求为 JSON，包含 `status: "success"`、`repository`、`branch`、`version`、`commit`、`summary`、`actor`、`url`、`pipelineUrl`、`documents` 和 ISO 时间 `occurredAt`。版本格式为 `release-` 加 20 位十六进制字符，提交为完整 Git 标识。

发布事件使用独立规则生成 NEEWER 品牌 ActionCard，包含更新摘要、手册数量、北京时间及“打开说明中心”“查看发布记录”两个按钮。Push 继续使用原有模板。通知共用现有 Redis 队列、投递记录和失败重试；同项目同版本在 24 小时内去重。

同一次提交先发送 Push 通知，CI 完成后再发送发布成功或流水线失败通知，两类事件独立去重。GitLab Push Hook 会附带变更文件路径，批量恢复资料时请求体可能很大；`/webhook` 接收上限为 16 MiB，入库和入队前移除提交中的 `added`、`modified`、`removed` 文件列表，钉钉只展示提交摘要。普通管理 API 仍使用 1 MiB 接收上限。

接口成功返回 `success: true`、`type: "release"` 和 `eventId`。Redis 模式的 `202` 表示已入队，最终发送结果由通知任务及 Worker 日志确认；调用方不能把 `ignored: true` 当作发布通知成功。

更新已部署的服务时执行 `deploy.bat --use-server-env`，沿用服务器 `.env`。部署仅重建 API 和 Worker，运行中的 Redis/PostgreSQL 保持运行；启动验收失败时恢复上一应用镜像。

GitLab 项目 Webhook 可勾选 Pipeline events 并指向同一 `/webhook`。服务识别 `X-Gitlab-Event: Pipeline Hook`，只为 `failed` 状态生成失败卡片，展示失败任务并提供流水线和提交入口。失败通知由 GitLab 直接触发，不依赖 Runner 的后续任务；同一流水线五分钟内去重，流水线变量不会进入通知或事件存储。
