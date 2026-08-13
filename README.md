# RelayHub

一个最小化的 Git Webhook 中转服务：

```text
GitHub / GitLab -> POST /webhook -> DingTalk
```

没有 PostgreSQL、Redis、队列、Worker 或管理接口。只有一个业务 URL。

## 配置

直接编辑项目根目录的 `.env`：

```dotenv
APP_HOST=0.0.0.0
APP_PORT=8000
DINGTALK_ACCESS_TOKEN=<钉钉机器人 URL 中的 access_token>
DINGTALK_SECRET=<钉钉机器人 SEC 开头的加签密钥>
DELIVERY_TIMEOUT_MS=10000
```

`.env` 被 Git 忽略，但会由 `deploy.bat` 上传到服务器。一个实例对应一个钉钉机器人。

## Webhook URL

```text
POST https://<域名>/webhook
```

健康检查：`GET https://<域名>/health`。

GitHub 设置：Content type 选择 `application/json`，Secret 留空，只订阅 Push。

GitLab 设置：Secret token 留空，触发器选择 Push events。

服务不验证调用方身份，任何能访问 `/webhook` 的客户端都能触发钉钉消息，因此只应部署在可信内网。

## 部署

```powershell
.\deploy.bat
```

脚本会测试、构建、上传 `.env`，然后在 `root@192.168.2.82:2033` 的 `/service/relayhub` 删除旧 RelayHub 容器并创建一个新的 `api` 容器。
