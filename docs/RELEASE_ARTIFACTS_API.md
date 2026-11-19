# RelayHub 发布制品 API

RelayHub 为研发流水线、桌面软件、测试工具和 DeviceMesh 提供统一的 APK/IPA 发布与下载入口。文件保存在 `RELEASE_ARTIFACTS_DIR` 指定的持久化目录，版本元数据保存在 RelayHub 数据库中。

## 认证

上传严格使用 `RELEASE_UPLOAD_TOKEN`，查询和下载严格使用 `RELEASE_READ_TOKEN`。两个变量均未配置时，对应接口返回 503；接口不会回退到 `ADMIN_API_TOKEN` 或 `WEBHOOK_RELEASE_TOKEN`。`WEBHOOK_RELEASE_TOKEN` 仅用于接收发布 Webhook，不能调用发布制品接口。

请求头：

```http
Authorization: Bearer <token>
```

## 项目和渠道

| project | channel | 文件 |
| --- | --- | --- |
| `neewer-home` | `android` | APK |
| `neewer-home` | `ios-test` | IPA |
| `neewer-home` | `ios-release` | IPA |
| `neewer-studio` | `android` | APK |
| `neewer-flash` | `android` | APK |
| `neewer-teleprompter` | `android` | APK |
| `neewer-mic` | `android` | APK |

接口接受项目和渠道别名，但建议流水线始终使用上表中的标准值。

## 上传

推荐使用 multipart：

```bash
curl --fail-with-body --silent --show-error \
  -X POST "$RELAYHUB_URL/api/v1/releases" \
  -H "Authorization: Bearer $RELEASE_UPLOAD_TOKEN" \
  -F "project=neewer-home" \
  -F "channel=ios-test" \
  -F "file=@build/NeewerHome.ipa" \
  -F "version=2.3.0" \
  -F "build=58" \
  -F "release_notes=修复设备连接并优化启动速度"
```

也支持桌面软件使用二进制请求体：

```bash
curl --fail-with-body --silent --show-error \
  -X POST "$RELAYHUB_URL/api/v1/releases" \
  -H "Authorization: Bearer $RELEASE_UPLOAD_TOKEN" \
  -H "Content-Type: application/octet-stream" \
  -H "X-Filename: NeewerHome.apk" \
  -H "X-Release-Project: neewer-home" \
  -H "X-Release-Channel: android" \
  -H "X-Release-Version: 2.3.0" \
  --data-binary @app-release.apk
```

单包最大 200 MB。服务器会计算 SHA-256；同一项目和渠道重复上传相同文件时返回 `200` 和 `duplicate: true`。每个项目和渠道保留最近 10 个版本。

## 查询

```http
GET /api/v1/releases?project=neewer-home&channel=ios-test&limit=10
GET /api/v1/releases/latest?project=neewer-home&channel=ios-test
GET /api/v1/releases/{id}
```

省略项目或渠道时可以查询全部范围，默认最多返回 150 条。

## 下载

```http
GET /api/v1/releases/{id}/download
```

下载接口返回原始 APK/IPA 二进制，并带有 `Content-Length`、`X-Release-Id` 和 `X-Release-SHA256`。桌面软件应在下载后校验 SHA-256，再交给安装流程。

## 与 DeviceMesh 的关系

RelayHub 是跨端发布和下载的权威入口。DeviceMesh 可以使用查询接口展示版本列表，再通过下载接口取得包并安装到真机；文件不需要在桌面软件、RelayHub 和 DeviceMesh 之间重复上传。
