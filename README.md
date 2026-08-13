# RelayHub

将 GitHub/GitLab Push Webhook 转发到钉钉机器人。

```text
GitHub / GitLab -> RelayHub -> DingTalk
```

## 配置

编辑根目录 `.env`：

```dotenv
APP_HOST=0.0.0.0
APP_PORT=8000
DINGTALK_ACCESS_TOKEN=<钉钉机器人 access_token>
DINGTALK_SECRET=<钉钉机器人 SEC 加签密钥>
DELIVERY_TIMEOUT_MS=10000
```

## 部署

```powershell
.\deploy.bat
```

部署目标：`root@192.168.2.82:2033:/service/relayhub`。

## 地址

```text
Webhook: http://192.168.2.82:8000/webhook
Health:  http://192.168.2.82:8000/health
```

GitHub 选择 Push 事件，GitLab 选择 Push events。服务不验证调用方身份，仅限可信内网使用。
