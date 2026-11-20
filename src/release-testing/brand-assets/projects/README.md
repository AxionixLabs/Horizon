# NEEWER 项目图标

这些 PNG 来自 Shenzhen NEEWER Technology Co., Ltd. 发布的官方 App Store 应用图标。下载时通过 Apple Lookup 接口核对应用 ID、名称和开发者 ID（`1455948339`），并从 Apple 图片 CDN 获取原图。图标版权及商标归相应权利人所有，用于识别本管理页面中的对应项目。

| 项目 | 本地图标 | 官方应用页面 |
| --- | --- | --- |
| NEEWER Home | [home.png](home.png) | [App Store](https://apps.apple.com/us/app/neewer-home/id6742822634) |
| NEEWER Studio | [studio.png](studio.png) | [App Store](https://apps.apple.com/us/app/neewer-studio/id1455948340) |
| NEEWER Flash | [flash.png](flash.png) | [App Store](https://apps.apple.com/us/app/neewer-flash/id6776555841) |
| NEEWER Mic | [mic.png](mic.png) | [App Store](https://apps.apple.com/us/app/neewer-mic/id6474722966) |
| NEEWER Teleprompter | [teleprompter.png](teleprompter.png) | [App Store](https://apps.apple.com/us/app/neewer-teleprompter/id1617253547) |
| NEEWER Control Center / NCC | [control-center.png](control-center.png) | [App Store](https://apps.apple.com/us/app/neewer-control-center/id1664344174?mt=12) |
| NEEWER Studio Tablet | [studio-tablet.png](studio-tablet.png) | [App Store](https://apps.apple.com/us/app/neewer-studio-tablet/id6744914190) |

资源获取日期为 2026-11-20。原始 512×512 图像按比例缩小为 128×128 PNG，保留原始内容与配色；[sources.json](sources.json) 保存图片原始 URL、应用身份、尺寸和本地文件 SHA-256。

[project-logos.ts](../../project-logos.ts) 只负责展示映射，大小写和多余空格不影响识别，支持完整名称、简写及 NCC 别名；Studio 与 Studio Tablet 分别匹配各自图标。未识别的自定义名称显示通用项目图标，不重命名、不合并项目，也不改变持久数据。

图片通过生成文件以内嵌 data URL 随页面交付，兼容现有 `img-src data:`，部署不依赖 App Store 或 CDN。项目目录、当前项目标题、新建任务项目选择器及设置中的项目分组共用图标；名称仍保留为可访问文本。

更新 PNG 与对应的 `sources.json` 校验值后，从仓库根目录执行以下命令，重新生成 [project-logo-data.ts](../../project-logo-data.ts)：

```powershell
node src/release-testing/brand-assets/projects/generate.mjs
```
