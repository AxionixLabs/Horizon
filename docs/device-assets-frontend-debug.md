# 设备资产接口 · 前端调试说明

## 启动

```powershell
npm run dev
```

监听 `0.0.0.0:8000`，局域网直接访问：`http://<内网IP>:8000`。

启动后登录资产管理页面，点「接口白名单」，从禅道用户列表按中文名或禅道账号搜索并勾选；保存后立即生效，不需要重启。**接口始终注册，不再需要 `DEVICE_ASSET_CLIENT_ACCOUNTS`**。该环境变量只在数据库还没有白名单记录时作为兼容初始值。

本地是内存存储：设备数据和白名单重启都会清空。

## 请求头

每个请求都要带：

```
X-Client-Account: zhangsan
Content-Type: application/json   （仅 POST）
```

`X-Client-Account` 传**禅道账号 `account`**（不是中文名），账号必须在资产管理「接口白名单」里，否则 403。白名单的中文名 `realname` 只用于页面展示。

## 三个接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/device-assets/report` | 上报设备，成功 201 返回资产 |
| GET | `/device-assets/lookup` | 按唯一 `imei` 查询，直接返回资产对象 |
| POST | `/device-assets/{id}/return` | 归还，body 只有 `version` |

### 上报

```json
{ "serial": "a50a63e5", "brand": "Xiaomi", "model": "25019PNF3C", "imei": "356938035643809", "osVersion": "17", "internalUse": "自动化测试" }
```

成功返回资产对象：

```json
{ "id": "a-1", "systemAssetId": "AST-000001", "version": 1, "category": "phone", "brand": "Xiaomi", "model": "25019PNF3C", "imei": "356938035643809", "createdAt": "2026-12-12T06:28:59.554Z" }
```

### 查询

`GET /device-assets/lookup?imei=356938035643809`

```json
{ "id": "a-1", "systemAssetId": "AST-000001", "version": 1, "category": "phone", "brand": "Xiaomi", "model": "25019PNF3C", "imei": "356938035643809", "createdAt": "2026-12-12T06:28:59.554Z" }
```

IMEI 是唯一标识，成功 200 直接返回单个资产对象，不再包 `{ count, matches }`。查不到返回 `404 {"error":"未找到该 IMEI 对应的资产"}`；未传 imei 或不是 14–16 位数字返回 `400 {"error":"请提供有效的 IMEI（14–16 位数字）"}`。

### 归还

```json
{ "version": 2 }
```

成功 200 返回资产，借用字段清空、`version` 递增。

## 状态码

失败响应统一为 JSON `{"error":"..."}`，直接读取 `error` 展示即可，不需要按状态码映射文案；HTTP 状态码仍保留用于分支判断。

| 码 | 含义 |
|---|---|
| 200 | 成功 |
| 201 | 上报成功 |
| 400 | 参数错误 / 没带账号 |
| 403 | 账号不在名单 |
| 404 | 资产不存在 |
| 409 | 上报：设备已存在；归还：设备没借出 |
| 412 | 归还：version 过期，需重新查询 |
| 413 | 请求体过大 |
| 500 | 服务端异常 |

## 六个坑

1. **409 的 `error` 文案由后端映射**：上报重复时为“该 IMEI（或序列号）对应的设备已存在，请勿重复上报”，归还时为“该设备当前未处于借出状态，无法归还”；直接展示即可。
2. **归还前必须先查询拿 `version`**，猜版本一定 412。
3. **412 只出现在归还**，意思是数据被改过，重新查一次再还。
4. **IMEI 随便传**：空串、`null`、读不到的值都不会报错，服务端识别不出就当没传。
5. **`serial` 不会出现在返回里**，它只用来查重。
6. **不要带 Cookie**：接口跨域用的是 `Access-Control-Allow-Origin: *`，用 `credentials: "include"` 会被浏览器拦。

## curl 速查

```powershell
$base = "http://192.168.2.82"   # 本地调试时改成 http://<本机局域网IP>:8000

curl.exe -s -X POST "$base/device-assets/report" `
  -H "Content-Type: application/json" -H "X-Client-Account: zhangsan" `
  -d '{\"model\":\"25019PNF3C\",\"imei\":\"356938035643809\"}'

curl.exe -s "$base/device-assets/lookup?imei=356938035643809" -H "X-Client-Account: zhangsan"

curl.exe -s -X POST "$base/device-assets/<id>/return" `
  -H "Content-Type: application/json" -H "X-Client-Account: zhangsan" -d '{\"version\":2}'
```

浏览器 F12 里如果看到 CORS 报错，先看 Network 里的 `OPTIONS` 请求是不是 204，再看响应头有没有 `access-control-allow-origin`。
