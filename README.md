# RelayHub 消息通知总线

RelayHub 接收经过 HMAC 签名的 Webhook，把消息格式化为统一结构，按 Webhook 配置扇出到 HTTP 渠道，并通过 Redis 队列异步投递。PostgreSQL 保存渠道、Webhook 和每次投递状态。

## 能力

- HMAC-SHA256 验签和时间窗口防重放
- 调用方 `dedupKey` 24 小时去重
- 一条消息扇出多个 HTTP 渠道
- GitHub/GitLab Push 格式化为钉钉 Markdown
- 钉钉自定义机器人加签投递
- Redis ready / processing / delayed 队列和崩溃恢复
- 指数退避重试及最终失败记录
- PostgreSQL 持久化配置和投递日志
- 独立 API、worker 进程和 Docker Compose 部署

## 启动

从 `.env.example` 创建 `.env`，至少设置以下随机强密码：

```dotenv
POSTGRES_PASSWORD=replace-with-a-strong-password
REDIS_PASSWORD=replace-with-a-strong-password
ADMIN_API_KEY=replace-with-a-long-random-token
```

`DATABASE_URL` 和 `REDIS_URL` 在 Compose 内会自动生成，然后启动：

```bash
docker compose up -d --build
curl http://127.0.0.1:8000/health
```

### Windows 一键部署

根目录的 `deploy.bat` 默认部署到 `root@192.168.2.82:2033` 的 `/service/relayhub`。直接双击，或在 PowerShell 中运行：

```powershell
.\deploy.bat
```

脚本会依次执行测试、类型检查、构建、打包和上传。远端部署会先执行 `docker compose down --remove-orphans` 删除本项目的旧容器，再创建新容器。该操作不会附带 `--volumes`，PostgreSQL 和 Redis 的数据目录会保留。服务在重建期间会短暂不可用。

当前使用交互式密码登录，上传和远端执行时会各提示一次 SSH 密码；密码不会写入脚本。首次部署会在服务器生成 `/service/relayhub/.env`，后续部署保留已有密码和数据。

部署完成后在服务器读取管理密钥：

```bash
grep '^ADMIN_API_KEY=' /service/relayhub/.env
```

## 配置渠道和 Webhook

所有管理请求使用 `Authorization: Bearer <ADMIN_API_KEY>`。

```bash
curl -X POST http://127.0.0.1:8000/v1/admin/channels \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"ops","url":"https://example.com/notifications"}'
```

记录响应中的渠道 `id`，再创建 Webhook。省略 `secret` 时服务会生成并在本次响应中返回：

```bash
curl -X POST http://127.0.0.1:8000/v1/admin/webhooks \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"ci","key":"ci","channelIds":["<channel-id>"],"eventAllowlist":["build.failed"]}'
```

### GitHub/GitLab Push -> 钉钉

创建钉钉渠道。凭据保存在渠道配置中，因此可以同时配置多个机器人；创建响应会对凭据脱敏：

```bash
curl -X POST http://127.0.0.1:8000/v1/admin/channels \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"研发群","kind":"dingtalk","accessToken":"<robot-access-token>","secret":"<robot-secret>"}'
```

创建 GitHub Webhook：

```bash
curl -X POST http://127.0.0.1:8000/v1/admin/webhooks \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"GitHub Push","key":"github-push","secret":"<github-webhook-secret>","provider":"github","formatter":"github-gitlab-push","channelIds":["<dingtalk-channel-id>"],"eventAllowlist":["push"]}'
```

在 GitHub 仓库 Webhook 中填写 `https://<域名>/v1/webhooks/github-push`，Content type 选择 `application/json`，Secret 与上面一致，只订阅 Push 事件。RelayHub 校验 `X-Hub-Signature-256`。

GitLab 使用相同格式器，把 `provider` 改为 `gitlab`。兼容两种认证：

- 推荐：GitLab Signing token，`secret` 保存完整的 `whsec_...` token，并校验 Standard Webhooks 签名和时间戳。
- 兼容旧配置：Secret token，`secret` 保存该 token，并校验 `X-Gitlab-Token`。

GitLab Webhook URL 填写 `https://<域名>/v1/webhooks/gitlab-push`，触发器选择 Push events。Tag Push Hook 也受支持。

## 发送通知

请求头 `X-Relay-Timestamp` 是 Unix 秒；签名内容为 `<timestamp>.<原始请求体>`，使用 Webhook secret 计算 HMAC-SHA256 hex。

```js
import { createHmac } from "node:crypto";

const body = JSON.stringify({
  event: "build.failed",
  title: "Production build failed",
  body: "Pipeline #1042 failed",
  severity: "error",
  dedupKey: "pipeline-1042-failed",
  data: { pipelineId: 1042 }
});
const timestamp = Math.floor(Date.now() / 1000).toString();
const signature = createHmac("sha256", process.env.WEBHOOK_SECRET)
  .update(timestamp).update(".").update(body).digest("hex");

const response = await fetch("http://127.0.0.1:8000/v1/webhooks/ci", {
  method: "POST",
  headers: { "content-type": "application/json", "x-relay-timestamp": timestamp, "x-relay-signature": signature },
  body
});
console.log(await response.json());
```

响应中的 `id` 可查询完整投递过程：

```text
GET /v1/admin/deliveries/<notification-id>
```

## 本地开发

```bash
npm install
npm run typecheck
npm test
npm run build
```

本地直接运行 API/worker 时需要提供 `.env.example` 列出的环境变量。Node 本身不会自动读取 `.env`；可由 shell、IDE 或容器注入。

## Nginx

Nginx 反向代理到 `http://127.0.0.1:8000` 即可。Webhook 请求体上限为 1 MiB，代理层的 `client_max_body_size` 应设为相同或更小的值。
