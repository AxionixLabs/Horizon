# 星枢 — NEEWER 微宇宙

任务管理门头已使用星系场景，占据独立整行。首次进入默认收起，首次展开才下载场景脚本、样式和图片；折叠、离屏、后台及切换页面停止持续绘制。暂停、视角与场景实例在当前页面的数据刷新和展开收起之间保留。场景失败由门头局部处理，下方任务筛选和详情仍可使用。

## 数据来源

`frontend/features/testing/header-model.ts` 是任务数据到场景的唯一投影。`TaskHero` 将真实项目、业务分类、Logo、任务数量、待签发信号和当前筛选交给 `HeaderHost`，再按需加载 `frontend/features/task-header/galaxy/index.ts`。

- 行星按实际项目生成，数量不固定为七个。星系按项目的业务分类和已注册模块生成；既无项目也无模块入口的分类不生成主恒星。
- 项目图片直接使用已保存的 `project.logoDataUrl`。七张样板 PNG 和来源快照已经移除，没有项目名称到静态图片的映射。替换、删除、重新载入均使用主项目数据；删除后的通用图标由既有项目设置逻辑提供。
- 图像保留原比例、完整四角及原色；球壳、光照和行星环独立绘制。迟到的图片解码不能覆盖更新后的资源。
- 点行星选择项目，点恒星选择业务分类，与下方项目选择器共享范围；点击不移动星系或重建任务卡片。全部任务仍可通过项目选择器返回。
- `visualIdentity.seed` 提供稳定视觉种子；当前会话中，数据刷新、改名、换图和重排保持已有轨道槽位。
- 待签发特效只读取投影信号，不生成报告、不签发、不发送通知。
- 植物与资产行星对应已注册的 `plants`、`assets` 模块，沿用 `management:read` 入口权限，分别跳转到 `#plants`、`#assets`。侧边栏、平台总览和直接链接也可进入。

两个模块目前只有独立的路由和占位页，没有植物、设备、借还或库存业务，也没有新增数据库表、接口与写入权限。后续开发者分别在 `frontend/features/plants/PlantsPage.tsx`、`frontend/features/assets/AssetsPage.tsx` 接替占位内容；导航和星球入口无需重写。新增业务域及操作权限按仓库规范另行实现，不把入口权限当作业务写权限。占位页返回任务管理时保留筛选，门头默认收起。

## 模块边界

`galaxy/` 内按 `model`、`math`、`runtime`、`render`、`effects`、`ui`、`assets` 分层。仅依赖门头显示契约，不访问业务 API、仓储或样板文件。共享一个 RAF 调度器；星系各自保存视角与时钟。拖拽按帧合并，特效数量、绘制分辨率和缓存均有上限。背景许可和署名见 [资源说明](../frontend/features/task-header/galaxy/assets/LICENSE.md)。

`.artifacts/galaxy-preview` 保留独立调试外壳，直接引用生产场景，不维护第二套实现。它使用 `test/helpers/galaxy-fixture.ts` 的模拟数据，不读取生产凭据；Logo 浏览器检查临时生成测试图片。正式构建不依赖 `.artifacts` 或测试文件。

## 相关验证

```powershell
npm run typecheck:frontend
npm run typecheck:test
npm run build:frontend
node --import tsx --test test/unit/galaxy/*.test.ts test/unit/task-workspace.test.ts test/architecture/galaxy.test.ts test/architecture/dependencies.test.ts
node --import tsx --test test/integration/galaxy-header-browser.test.ts
```

浏览器检查使用隔离内存仓储，通过正式 API 和正式前端构建验证 Logo 替换、删除、刷新、项目筛选、折叠暂停、尺寸切换和故障恢复，不连接生产数据库或真实通知。截图生成于 `.artifacts/galaxy-integration/`；它们使用测试图片，不是线上项目配置截图。
