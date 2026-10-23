# 辅助脚本

此目录保存需要手动运行的独立工具脚本。每天 17:00 自动统计由服务内的 [src/zentao-statistics](../src/zentao-statistics) 执行，配置、统计字段和查询方式见[架构文档](../ARCHITECTURE.md#禅道-bug-定时统计)。自动任务无需打开脚本编辑器或填写表单。

## 禅道未关闭 BUG 统计

[zentao-bug-statistics.js](zentao-bug-statistics.js) 从禅道读取产品和 BUG，按产品及 App/Web 分组展示统计，可将结果提交到钉钉连接器。

### 运行方式

1. 将脚本全文复制到支持 `Input.formAsync`、`Output.info`、`Output.table`、`Output.error` 的脚本编辑器中运行。运行环境还需提供 `fetch`、`URL`、`AbortController` 等 Web API，并支持顶层 `await`。这些输入输出接口由宿主提供，不能直接使用 `node` 执行。
2. 在弹出的表单中填写禅道安装地址、API Token 和统计范围。浏览器环境运行时，禅道接口需满足页面的 HTTPS 和跨域要求。
3. 选择“仅预览”查看分组统计、产品统计及 JSON；该模式不会调用连接器。
4. 需要提交时，填写钉钉连接器的 `https://connector.dingtalk.com/webhook/flow/<流程标识>` 地址，并选择“发送到连接器”。回执表示连接器接收结果，最终表格写入情况需查看连接器流程记录。

地址和 Token 在运行时填写，不保存到脚本。

### 统计范围与口径

- App：Studio（19）、Control Center（21）、Home（18）、Teleprompter（23）、Studio Tablet（20）、NEEWER Flash（38）。
- Web：ERPQ7（12）、SZQ8WMS（14）、工厂 ERPQ9（15）、P1 财务系统（17）、项目管理系统（32）。
- 支持 App、Web、App + Web 和自定义范围；自定义填写产品 ID 或完整名称。
- 未关闭 BUG = 待修复 + 待回归 + 延期 + 其他未关闭；排除已关闭及已删除 BUG，不按项目 ID 过滤。
- 所有产品分页采集成功后才会提交。输出的 `products` 是逐产品数据，`groups` 是分组小计；连接器可按 `products[].recordKey` 更新同日同产品记录。

预设产品范围由脚本中的 `STATS_GROUPS` 维护；它不读取 RelayHub 的 `.env`。调整日报产品范围时，应同步核对这里的预设。
