# 项目业务分类

平台配置支持固定的五个业务分类：App（`app`）、Web（`web`）、AI（`ai`）、效能平台（`productivity`）、家园（`community`）。

业务保存在项目的 `business` 字段中。任务沿用 `projectId` 引用所属项目，不复制业务字段。iOS、Android、macOS、Windows 等适配平台及其 `kind` 与业务分类独立。

## 配置操作

- 平台配置顶部按业务筛选，默认显示全部；项目卡片上的业务选择器保存后立即生效。
- 新增项目平台时可选择所属业务，默认使用当前筛选业务（全部时默认 App）。给已有项目增加适配端时沿用该项目业务，禁止在新增弹层内改写它。
- 业务筛选下排序仅调整当前业务项目的位置，提交完整项目顺序，保留其他业务项目的原位置。项目内适配平台排序保持原行为。
- 分类修改沿用项目管理权限。任务、进度、附件和报告关联不因分类调整而改变。

## API 与存储

- `POST /api/v1/management/projects`：可选 `business`，省略为 `app`。
- `PATCH /api/v1/management/projects/:id`：支持 `business`，只接受上述五个值。
- `PATCH /api/v1/management/targets`：可选 `newProjectBusiness`，仅用于此批新增的项目，不覆盖已有项目分类。省略时为 `app`。
- 项目仍保存在 `release_testing_projects.data` JSONB 中，无新增表或列。
- 读取未分类的已有记录时统一返回 App；以后保存项目时持久保存分类。
- 迁移 15 在 [project-business.sql](../deploy/sql/project-business.sql)。发布时使用部署管理员对目标数据库执行一次数据回填；脚本可重跑，只补齐缺失分类，不覆盖后续人工配置。应用启动不执行建表或数据回填。
