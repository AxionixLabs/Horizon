# Horizon 集成工作平台

汇聚研发、测试与业务数据，生成 QA 日报、同步任务变更，并通过钉钉统一发送通知。

## 本地启动

需要 Node.js 24+ 和 npm。

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm run build:frontend
npm run dev
```

按示例配置启动后访问 `http://127.0.0.1:8000/health`。管理平台统一要求登录；首次启动前填写 `AUTH_BOOTSTRAP_USERNAME`、`AUTH_BOOTSTRAP_PASSWORD`。生产建表见 [登录与权限](ARCHITECTURE.md#http-接口与能力入口)。本地默认使用内存存储和内联投递；真实发送前填写 `.env` 中的钉钉凭据。

点击登录页的“访客访问资产”即可免密查询、借用和导出资产。访客无权归还或管理资产。任何能打开该页面的人都可以使用访客入口，请限制平台的网络访问范围。可选的 `AUTH_GUEST_USERNAME` 和 `AUTH_GUEST_PASSWORD` 仅用于另建密码登录账号，免密入口无需配置。

管理前端隔离开发：`npm run dev:management`，访问 `http://127.0.0.1:8787/management`。同一进程提供热更新和内存 API，不读取 `.env`、不启动通知，登录初始账号通过进程环境变量配置；数据重启后清空。完整服务的管理页面由 `npm run build` 构建后交付。

## 检查与部署

```powershell
# 完成与本次改动相关的验证后部署
.\deploy.bat
```

部署始终使用本地根目录 `.env`，并同步覆盖服务器 `.env`。目标为 `192.168.2.82:2033:/service/platform`。部署前按本次变更完成相关测试、类型检查及必要构建；不强制运行完整 `npm run verify`。部署终端以三段本地流程（ASSEMBLE / TRANSFER / ACTIVATE）连接七道远端发布门（BUILD / PREFLIGHT / ACTIVATE / MIGRATE / READINESS / PROXY / SEAL）。阶段完成、重试次数和远端耗时来自真实执行；完整健康检查和发布清单写入后才显示 RELEASE ONLINE。失败保留原始日志、退出码与回滚反馈。使用无 ANSI 的文本布局，兼容 CMD、Windows Terminal、SSH 及日志重定向，不显示配置内容或凭据。

生产服务器首次启用无端口访问时，将 [deploy/nginx/platform.conf](deploy/nginx/platform.conf) 合并到 Nginx 配置，确认 `nginx -t` 通过后执行 `systemctl reload nginx`。API 只接受服务器本机 `127.0.0.1:8000` 的代理请求。

## 文档

- [架构、业务规则与运维](ARCHITECTURE.md)
- [测试交付与发布验证需求基线](REQUIREMENTS.md)
- [开发与 Agent 协作约定](AGENTS.md)
- [环境变量示例](.env.example)
- [Iris 内网发布与运营平台规划](docs/IRIS_OPERATIONS.md)
- [任务进度通知与预览](docs/TASK_NOTIFICATIONS.md)
- [资产管理产品需求与 UI 出图说明](docs/ASSET_MANAGEMENT_UI_REQUIREMENTS.md)
- [测试手机借还迁移需求](docs/PHONE_LOAN_REQUIREMENTS.md)
- [管理平台实时同步与草稿保护](docs/LIVE_SYNC.md)
- [任务分页、筛选与归档](docs/TASK_WORKSPACE.md)
- [超管调整测试阶段](docs/TASK_STAGE_CORRECTION.md)
- [项目通用回归范围与报告取值](docs/PROJECT_REPORT_SCOPE.md)
- [项目业务分类与存量配置](docs/PROJECT_BUSINESS.md)
- [星系门头与项目 Logo 数据](docs/GALAXY_HEADER.md)
- [人员与权限、一次性密码保存](docs/ACCOUNT_MANAGEMENT.md)
- [加班清单、访问授权与存储](docs/OVERTIME.md)
- [加班 AI 草稿、取材与部署](docs/OVERTIME_AI.md)
- [AI 能力设置与扩展](docs/AI_CAPABILITIES.md)
- [AI 工作框架分阶段验收清单](AI_WORK_FRAMEWORK_CHECKLIST.md)
- [AI 工作框架契约、运行与恢复](docs/AI_WORK_FRAMEWORK.md)
- [禅道缺陷分析确认流程（客户端接入）](docs/zentao-bugs-events-client.md)
- [设备资产接口（Iris 客户端接入）](docs/HORIZON_DEVICE_ASSET_API.md)
- [QA 日报回顾（内网）](http://192.168.2.82/reports/qa?profile=web)
