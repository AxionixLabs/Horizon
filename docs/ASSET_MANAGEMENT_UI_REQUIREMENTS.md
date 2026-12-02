# 资产管理产品需求与 UI 说明

本文件仅作入口指针，不维护需求正文或裁决表。需求唯一来源：[RelayHub 资产管理产品需求说明书 V2.2](RelayHub资产管理产品需求说明书_V2.2.docx)（[PDF](RelayHub资产管理产品需求说明书_V2.2.pdf)）。

UI 定稿：[资产台账](UI_V2/RelayHub-资产管理-UI-V2.html)、[配置通知消息](UI_V2/RelayHub-配置通知消息-UI-V2.2.html)，图稿见 [UI_V2](UI_V2/)。历史稿 [PHONE_LOAN_REQUIREMENTS.md](PHONE_LOAN_REQUIREMENTS.md) 仅作参考，冲突以 V2.2 为准。

## 后续版本口径（本版不实施、不排期）

资产台账与借出/归还弹窗的「使用人」名单，本版复用站点人员目录（release-testing personnel），不做实时钉钉接入。后续接入钉钉通讯录时，复用现有 `DINGTALK_CONTACT_MCP_URL` 与「数据设置 → 人员 → 同步部门树」的人员同步能力，不新写钉钉 SDK。
