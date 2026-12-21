# Horizon 设备资产接口

地址：`http://192.168.2.82`（局域网调试可用 `http://<内网IP>:8000`；接口支持 CORS 与 OPTIONS 预检）

请求头：`X-Client-Account`（必带，账号须在 `DEVICE_ASSET_CLIENT_ACCOUNTS` 内）

## 状态码

业务校验错误直接由 HTTP 状态码表示，响应无 body。例外：路由前的非法 JSON 返回 `400 {"error":"invalid JSON"}`；请求体过大（413）、服务端异常（500）等全局错误也可能返回 `{"error":"..."}`。请优先按状态码处理。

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
| internalUse | string | 内测用途 |
| userId | string | 当前使用人账号，空闲为空 |
| userName | string | 使用人姓名，空闲为空 |
| borrowType | string | internal / external |
| dueDate | string | 预计归还日期，仅组外 |
| borrowedAt | string | 借出日期 |
| note | string | 备注 |
| overdueDays | integer | 逾期天数，仅组外 |
| isOverdue | boolean | 是否逾期，仅组外 |
| createdAt | string | 入库时间 |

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
| internalUse | string | 否 | ≤100 字符 |

```json
{ "serial": "a50a63e5", "brand": "Xiaomi", "model": "25019PNF3C", "imei": "356938035643809", "osVersion": "17", "internalUse": "自动化测试" }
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
| imei | string | 条件 | ≤32 字符，按台账中任一 IMEI 精确匹配（同一字段可存多个号码）；与 model 至少传一个 |
| model | string | 条件 | ≤200 字符，模糊匹配 |
| brand | string | 否 | 配合 model 缩小范围 |
| limit | integer | 否 | 1–50，默认 10 |

### 响应参数

| 字段 | 类型 | 说明 |
|---|---|---|
| count | integer | 匹配数量 |
| matches | array | 资产对象数组 |

查不到返回 `{ "count": 0, "matches": [] }`。

### 状态码映射

| 状态码 | 场景 |
|---|---|
| 200 | 查询成功（含 0 条） |
| 400 | imei 与 model 都未传 / limit 非法 |
| 403 | 账号不在名单 |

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
