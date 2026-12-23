# Horizon 设备资产接口

地址：`http://192.168.2.82`（局域网调试可用 `http://<内网IP>:8000`；接口支持 CORS 与 OPTIONS 预检）

请求头：`X-Client-Account`（必带，账号须在设备资产接口白名单内）

## 调用账号白名单

设备资产接口始终注册，不再依赖部署环境变量开关；白名单由资产管理自己维护。登录拥有 `management:read` 权限的账号后：

- 页面入口：`资产管理 → 接口白名单`，从禅道用户列表搜索并勾选（显示中文名和禅道账号，保存后立即生效，无需重启）
- 禅道用户目录：`GET /api/v1/management/device-asset-clients/zentao-users` 返回 `{ "users": [{ "account": "zhangsan", "realname": "张三" }] }`（使用 QA 报表的禅道连接）
- 管理接口：`GET /api/v1/management/device-asset-clients` 读取 `{ accounts, realnames, revision, updatedAt?, updatedBy? }`
- 保存：`PUT /api/v1/management/device-asset-clients`，body `{ "revision": <上一次读取的版本>, "accounts": ["zhangsan"], "realnames": { "zhangsan": "张三" } }`；版本过期返回 `409`，重新读取后再保存

**授权匹配只看禅道 `account`**（即 `X-Client-Account` 请求头的值），忽略首尾空格和大小写；`realname` 中文名只用于页面展示和搜索，不参与校验。保存后新请求立即使用新名单。旧 `DEVICE_ASSET_CLIENT_ACCOUNTS` 环境变量仅兼容作为数据库尚无白名单记录时的初始值（没有中文名）；页面保存后以页面名单为准（清空后不再回退到环境变量）。`device-assets` 模块不再因未配置该变量而拒绝注册。

## 状态码

失败响应统一为 JSON：`{"error":"后端映射后的中文业务提示"}`。HTTP 状态码保留用于区分错误类型，前端可直接展示 `error` 字段，不需要再按状态码维护错误文案映射。`OPTIONS` 预检成功响应无 body。

| 状态码 | 枚举 | 含义 |
|---|---|---|
| 200 | ok | 成功 |
| 201 | created | 创建成功 |
| 400 | bad_request | 请求参数错误 |
| 403 | forbidden | 账号未授权 |
| 404 | not_found | 资产不存在 |
| 409 | conflict | 状态冲突：设备已存在 / 设备未处于借出 |
| 412 | version_conflict | 版本已变化，需重新查询 |
| 413 | payload_too_large | 请求体过大 |
| 500 | internal_error | 服务端异常 |

## 资产对象（响应参数）

| 字段 | 类型 | 说明 |
|---|---|---|
| id | string | 主键 |
| systemAssetId | string | 编号，如 AST-000231 |
| version | integer | 版本号，归还时回传 |
| category | string | phone |
| brand | string | 品牌 |
| model | string | 型号 |
| imei | string | IMEI，可为空 |
| osVersion | string | 系统版本 |
| userId | string | 当前使用人账号，空闲为空 |
| userName | string | 使用人姓名（按 userId 从人员目录匹配），空闲为空 |
| borrowType | string | internal / external |
| dueDate | string | 预计归还日期，仅组外 |
| borrowedAt | string | 借出日期 |
| note | string | 备注 |
| overdueDays | integer | 逾期天数，仅组外 |
| isOverdue | boolean | 是否逾期，仅组外 |
| createdAt | string | 入库时间 |

原 `internalUse`（内测用途）只是选填展示字段，不参与查询、借还、权限或校验，现已从资产资料和上报接口中移除。旧台账里即使还保留该键，接口也不再返回；上报时若仍携带会被忽略。

## 1. 上报设备

`POST /device-assets/report`

### 请求参数

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| serial | string | 否 | 4–64 字符，`A-Z a-z 0-9 . _ : -`；仅用于查重，不写入台账 |
| category | string | 否 | 默认 phone |
| brand | string | 否 | ≤200 字符 |
| model | string | 否 | ≤200 字符 |
| imei | string | 否 | ≤32 字符；只识别 14–16 位数字 |
| osVersion | string | 否 | ≤200 字符 |

```json
{ "serial": "a50a63e5", "brand": "Xiaomi", "model": "25019PNF3C", "imei": "356938035643809", "osVersion": "17" }
```

### 响应参数

成功 `201`：资产对象。

规则：按 IMEI、serial 查重，命中返回 `409`，否则新建。

### 状态码映射

| 状态码 | 场景 |
|---|---|
| 201 | 新建成功 |
| 400 | serial 格式错误 / 类别不合法 / 字段超长 / JSON 非法 |
| 403 | 账号不在名单 |
| 409 | IMEI 或 serial 命中已有设备 |
| 413 | 请求体过大 |
| 500 | 服务端异常 |

## 2. 查询资产

`GET /device-assets/lookup`

### 请求参数

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| imei | string | 是 | 14–16 位数字，按台账中任一 IMEI 精确匹配（同一字段可存多个号码） |

### 响应参数

成功 `200` 直接返回单个资产对象（不再包 `{ count, matches }`），字段同“资产对象”表。IMEI 是唯一标识，不再接受 `model` / `brand` / `limit` 查询。

### 状态码映射

| 状态码 | 场景 |
|---|---|
| 200 | 查询成功，响应体为单个资产对象 |
| 400 | 未传 imei 或 imei 不是 14–16 位数字 |
| 403 | 账号不在名单 |
| 404 | 未找到该 IMEI 对应的资产 |
| 500 | 服务端异常 |

## 3. 登记归还

`POST /device-assets/{id}/return`

### 请求参数

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| version | integer | 是 | ≥1，来自查询结果 |

```json
{ "version": 4 }
```

### 响应参数

成功 `200`：资产对象，借用字段清空、`version` 递增。

重复提交（版本等于归还前或归还后）幂等返回 `200`。

判断顺序：资产存在 → 是否处于借出 → 版本。

### 状态码映射

| 状态码 | 场景 |
|---|---|
| 200 | 归还成功 |
| 400 | version 缺失或非正整数 |
| 403 | 账号不在名单 |
| 404 | 资产不存在 |
| 409 | 设备未处于借出状态 |
| 412 | 版本已变化 |
| 500 | 服务端异常 |
