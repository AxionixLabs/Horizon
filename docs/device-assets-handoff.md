# 设备资产接口 · 开发交接

## 1. 背景

资产台账（测试手机借还）目前只能在 Horizon 网页端手工录入。目标是让 Iris 客户端读取手机信息后调用 Horizon 接口完成入库与归还，减少手工填表。

- **Horizon 是服务端**，对外提供 HTTP 接口；
- **Iris 是客户端**，只调用，不监听端口；
- 借出功能已确认砍掉，只保留上报、查询、归还。

## 2. 协议定稿

完整协议见 `docs/HORIZON_DEVICE_ASSET_API.md`，机器可读契约见 `docs/device-asset-api.openapi.json`。

### 2.1 地址与认证

```
http://<内网IP>:8000
```

不设 `/api/v1` 前缀。每个请求必须带：

```http
X-Client-Account: zhangsan
```

账号须在资产管理「接口白名单」内（`GET/PUT /api/v1/management/device-asset-clients` 维护，登录账号需 `management:read`）。页面从禅道用户目录（`GET .../zentao-users`）勾选，保存 `account` 和 `realname`；请求头 `X-Client-Account` 传禅道账号并按它匹配，中文名仅用于展示。未带或不在名单返回 400 / 403，响应体为 `{"error":"..."}`。旧 `DEVICE_ASSET_CLIENT_ACCOUNTS` 仅在数据库尚无白名单时作为兼容初始值，不再控制模块是否注册。

### 2.2 三个接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/device-assets/report` | 上报设备，成功 201 返回资产对象 |
| GET | `/device-assets/lookup` | 按唯一 `imei` 精确查询，直接返回单个资产对象；查不到 404 |
| POST | `/device-assets/{id}/return` | 归还，body 只有 `{ "version": N }` |

上报参数（全部可选，但至少要能识别设备）：

| 参数 | 规则 |
|---|---|
| `serial` | 4–64 字符，`A-Z a-z 0-9 . _ : -`，仅查重，不写入台账 |
| `category` | 固定 `phone` |
| `brand` / `model` / `osVersion` | ≤200 字符 |
| `imei` | ≤32 字符，只识别 14–16 位连续数字，识别不到按未提供 |
| `internalUse` | ≤100 字符 |

查重：先 IMEI（数字部分精确），再 serial（映射表）。命中返回 409，不更新已有资产。

### 2.3 错误响应直接返回业务信息

失败响应统一为 JSON `{"error":"..."}`，前端直接展示 `error` 文案，不需要按状态码映射；HTTP 状态码继续保留：

| 码 | 含义 |
|---|---|
| 400 | 参数错误 / 没带账号 |
| 403 | 账号不在名单 |
| 404 | 资产不存在 |
| 409 | 上报：设备已存在；归还：设备未借出 |
| 412 | 归还：version 不匹配 |
| 413 | 请求体过大 |
| 500 | 服务端异常 |

请求体不是合法 JSON 时同样返回 JSON 错误：`400 {"error":"invalid JSON"}`。

## 3. 后端实现

### 3.1 文件

| 文件 | 行数 | 职责 |
|---|---|---|
| `src/device-assets/config.ts` | 解析兼容初始值 `DEVICE_ASSET_CLIENT_ACCOUNTS` |
| `src/device-assets/client-service.ts` / `client-repository.ts` | 白名单持久化（内存 / Postgres）、乐观锁保存、请求时实时校验 |
| `deploy/sql/device-asset-clients.sql` | `device_asset_client_settings` 表 |
| `src/device-assets/repository.ts` | 28 | 序列号 → 资产 id 映射，内存 / Postgres 两套 |
| `src/device-assets/service.ts` | 102 | 上报查重、查询过滤、归还判断 |
| `src/device-assets/module.ts` | 76 | 路由、账号校验、CORS、预检、拒绝日志 |
| `deploy/sql/device-assets.sql` | 7 | `device_asset_serials` 表 |
| `scripts/seed-device-assets.mjs` | 80 | 灌调试数据 |
| `test/integration/device-assets-api.test.ts` | 101 | 4 个集成测试 |

### 3.2 改动

| 文件 | 改动 |
|---|---|
| `src/phone-loans/service.ts` | 新增只读 `find(id)`，归还前判断状态用 |
| `src/config.ts` | 新增可选配置 `deviceAssets` |
| `src/application.ts` | 始终注册 `device-assets` 模块，复用 `PhoneLoanService`；白名单由 `DeviceAssetClientService` 读取 |
| `src/server.ts` | `/device-assets/*` 的请求/响应日志；路由前错误也补 CORS 头 |
| `package.json` | 新增 `seed:devices` 脚本 |
| `.env.example` | `DEVICE_ASSET_CLIENT_ACCOUNTS` 改为兼容初始值 |

### 3.3 关键行为

- **账号校验**：`X-Client-Account` 去空格转小写后比对实时白名单；不通过直接返回 400/403。保存白名单后下一个请求立即生效。
- **操作人**：写入台账审计时记为 `iris:<account>`，不是平台账号。
- **CORS**：`Access-Control-Allow-Origin: *`，允许 `content-type, x-client-account`，`OPTIONS` 预检返回 204。仅用于内网调试，生产应改为白名单 Origin。
- **拒绝日志**：400/403 时输出 `{"event":"device-assets.rejected","path":...,"status":...,"reason":...}`，同时响应体返回 `{"error":"..."}` 给调用方。
- **请求日志**：`/device-assets/*` 每次请求和响应各一条，含 method、path、account、content-type、状态码。

## 4. 本地运行

```powershell
$env:DEVICE_ASSET_CLIENT_ACCOUNTS="zhangsan"  # 只是兼容初始值；也可以启动后在资产管理 → 接口白名单里设置
$env:AUTH_BOOTSTRAP_USERNAME="admin"
$env:AUTH_BOOTSTRAP_PASSWORD="Admin@123456"   # 至少 12 位
$env:ASTRA_QA_ACCESS_TOKEN="test-token"       # 启动必需，此处占位
$env:ASTRA_QA_SECRET="test-secret"            # 启动必需，此处占位
$env:APP_HOST="0.0.0.0"
npm run dev
```

默认监听 `0.0.0.0:8000`，局域网可访问。

灌调试数据：

```powershell
$env:ADMIN_PASS="Admin@123456"
npm run seed:devices
```

会建 6 台设备，并把 3 台登记为已借出（含一台超期），用于验证归还。

### 测试

```powershell
npx tsx --test test/integration/device-assets-api.test.ts
npm run typecheck
```

## 5. 调试结论（前端报 400 的排查）

用无头 Chrome 实测：

| 请求 | 结果 |
|---|---|
| `lookup?imei=...` + 账号头 | 200 |
| `lookup` 不带参数 | 400 `{"error":"请提供有效的 IMEI（14–16 位数字）"}` |
| 不带账号头 | 400 `{"error":"缺少客户端账号标识"}` |
| `report` + JSON | 201 |
| `report` + `FormData` | 400 `{"error":"invalid JSON"}` |
| `report` + 非法 JSON | 400 `{"error":"invalid JSON"}` |

前端 400 的三个原因：没带账号头、查询没带有效 `imei`、body 不是 JSON（用了 `FormData` 或没 `JSON.stringify`）。

正确写法：

```js
fetch("http://<IP>:8000/device-assets/report", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Client-Account": "zhangsan" },
  body: JSON.stringify({ model: "25019PNF3C" }),
});
```

前端说明另见 `docs/device-assets-frontend-debug.md`。

## 6. 待处理与风险

1. **内存存储**：未配置 PostgreSQL 时数据在内存，进程重启清空。接 Postgres 前需执行 `deploy/sql/device-assets.sql`。
2. **序列号实际会落库**：协议对外写“不写入台账”，实现上存在 `device_asset_serials`，只用于查重，不出现在台账视图。
3. **上报只新建不更新**：设备资料变化不会同步到已有资产，需要更新能力时要另加接口或改逻辑。
4. **借出接口缺失**：Iris 暂时不能借出，设备仍由网页端借出，Iris 只能归还。
5. **权限较弱**：账号白名单只校验调用方，不对应平台账号；审计里是 `iris:<account>`，不是平台用户 id。
6. **CORS 全开**：`*` 仅适合内网调试，上线前收紧。
7. **既有测试失败**（与本次改动无关）：
   - `test/architecture/runtime.test.ts` 通知文案断言期望 `horizon`，实际 `platform`；
   - `npm run typecheck:test` 在 `test-reports` 相关测试里有 `ReportReleaseSelection.version` 类型错误。

## 7. 协议演进（避免再走回头路）

- 最初误做成“Iris 暴露本地接口、Horizon 去调”，已推翻，现为 Horizon 提供接口、Iris 调用。
- 借出接口先砍掉，归还保留。
- 错误码从 `{ code }` 字段改为**只用 HTTP 状态码**。
- 路径去掉了 `/api/v1` 前缀。
- IMEI 不做强校验，读不到不报错。
- 去重只用 IMEI + 序列号弱校验，不建数据库唯一约束。

## 8. 当前仓库状态

- 以 `main` 最新提交为准；设备资产接口及白名单管理的改动均已提交。
- 运行环境：Node 24、npm 11；仓库无 `.env`。

## 9. 相关文档

| 文档 | 用途 |
|---|---|
| `docs/HORIZON_DEVICE_ASSET_API.md` | 协议正文 |
| `docs/device-asset-api.openapi.json` | OpenAPI 3.0.3 |
| `docs/device-assets-frontend-debug.md` | 给前端的调试说明 |
| `.artifacts/iris-handoff/` | 早期交给 Iris 的对接副本（内容可能滞后，以 `docs/` 为准） |
