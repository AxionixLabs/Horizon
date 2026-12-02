# 加班清单

入口为 `/management#overtime`。正式页面使用 React，保留独立原型的年度地层、清单、月历和简化表单；不依赖 `.artifacts`，不读取原型的 localStorage，也不自动导入演示记录。

## 访问权限

超级管理员在「数据设置 → 人员与权限 → 权限分组」创建或编辑分组，添加平台账号，勾选 **访问加班清单**，保存后生效。该权限标识为 `overtime:read`，只增加本模块访问能力，不改变角色及任务管理权限。超级管理员默认拥有该权限，管理员和普通人员均需分组授权。

| 身份 | 可查看 | 可填写、修改、删除 |
| --- | --- | --- |
| 未授权人员 | 无 | 无 |
| 获授权普通人员 | 本人记录 | 本人记录 |
| 获授权管理员 | 全部人员记录 | 本人记录 |
| 超级管理员 | 全部人员记录 | 本人记录 |

人员由服务端登录账号 ID 绑定，姓名保存为创建时的显示名称。同名人员不会合并；请求不能指定或修改人员。管理员查看他人记录时使用只读详情，没有保存或删除入口。CSV 和 Excel（`.xlsx`）导出使用当前账号可见范围内的筛选结果，包含全部匹配记录，不受当前分页影响。Excel 提供冻结表头、筛选及换行，日期和净加班小时为可排序、计算的数值；正文按文本保存，不执行公式。

入口无权限时显示锁，直接访问页面显示授权提示；所有接口再次鉴权。分组撤销对同一会话的后续请求立即生效。页面返回前台或重新进入时重读；无权限响应清除本模块数据并刷新登录权限。

## 记录规则与交互

- 右上角「导出当日」一键下载今天的 Excel，下载前重新读取当前账号可见记录，不受页面年份、月份和搜索筛选影响；无记录时提示，不下载空表。旁边的更多菜单可导出当前筛选的 Excel/CSV，也可选择其他日期导出 Excel。日期按浏览器本地日历计算，与记录表单一致。
- 日期支持 1900—9999 年；只读取选中年份的记录，年份索引独立查询，不一次加载全部历史正文。
- 表单包含日期、人员、加班内容、加班产物及开始/结束时间。人员不可修改，默认开始时间 18:45。
- 1、1.5、2、2.5、3、3.5 小时快捷按钮填写净时长；重复点击当前已选时长会清空结束时间。手动填写时间同步按钮选中状态。
- 每天 18:15—18:45 扣除实际重叠分钟；跨午夜需勾选次日。同账号的时段不能跨记录重叠，包括相邻年份。
- 已填时段净时长不足 60 分钟，或仅填写了一端时间，禁止保存。前后端共用相同规则。清空所有时段后可保存待补充记录；年度统计只计算有加班内容和有效时长的记录。
- 当前表单保留已存记录的多时段与额外休息数据；新记录不提供新增时段、额外休息输入或 AI 评估。
- 本人编辑未保存时关闭需要确认；切换到其他模块后草稿留在当前会话，返回继续填写。刷新/关闭标签页使用浏览器未保存保护，退出账号后不保留草稿。
- 年份选择和导出菜单在离开模块时关闭；低高度窗口下年份弹层内部滚动。新建记录与快捷当日导出均在点击时读取日期，跨午夜无需刷新。
- 保存不自动重试。相同新建请求重复提交可返回已存结果；修改、删除按 `revision` 检查冲突，失败时保留输入。列表重读不覆盖打开的表单。

## 架构与存储

- `src/overtime/model.ts`：纯时间计算、校验及汇总；前后端共用。
- `src/overtime/service.ts`：当前身份、可见范围、不可代填、版本冲突等业务规则。
- `src/overtime/repository.ts`：内存与 PostgreSQL 仓储；按账号串行化校验和保存。PostgreSQL 事务使用账号 advisory lock，避免空记录情况下并发插入重叠时段。
- `src/overtime/module.ts`：`RelayModule` HTTP 接入，在 `src/application.ts` 装配。
- `frontend/features/overtime/`：React 页面、年度导航、月历、清单及编辑抽屉，复用公共弹层、人员筛选、反馈和主题令牌。

生产采用 PostgreSQL 时，**发布前一次性执行 `deploy/sql/overtime.sql`**。对应迁移版本 16 导出于 `src/storage/database.ts`，启动期间不会自动执行 DDL。脚本只新增独立表和索引，可重复执行，不插入数据或默认授权。内存开发模式重启后清空；PostgreSQL 模式保留记录。

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/v1/overtime/years` | 当前可见范围的年份与记录数 |
| `GET /api/v1/overtime/records?year=2026` | 当前可见范围的年度记录 |
| `PUT /api/v1/overtime/records/:uuid` | `revision: 0` 新建；已有版本更新 |
| `DELETE /api/v1/overtime/records/:uuid?revision=1` | 删除本人指定版本的记录 |

PUT 只接受 `date`、`content`、`outcome`、`periods`、`rest`、`revision`。`periods` 为 `{ start, end, nextDay }[]`；时间使用 `HH:mm`，`rest` 为额外休息分钟，不含自动扣除的固定休息。响应禁止缓存。

## 验证

```powershell
npm run typecheck
npm run typecheck:frontend
npm run typecheck:test
npm run build:frontend
node --import tsx --test test/unit/overtime.test.ts test/unit/overtime-export.test.ts test/integration/overtime.test.ts test/integration/overtime-browser.test.ts test/integration/overtime-postgres.test.ts
```

PostgreSQL 集成测试通过 `RELAYHUB_TEST_POSTGRES_URL` 指定独立测试数据库，在随机 schema 内建表并清理，未配置时跳过。不应指向生产库。浏览器测试使用隔离内存数据，不调用真实通知。
