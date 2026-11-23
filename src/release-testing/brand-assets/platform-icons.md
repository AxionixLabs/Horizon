# 适配平台图标

平台标识保存在 [platform-icons.ts](../platform-icons.ts)，页面使用内嵌 SVG data URL，不依赖 CDN，也不增加图片域名白名单。总览、任务适配平台选择和设置复用同一映射；图标仅作辅助，平台名称始终保留。

SVG 路径取自 [Simple Icons 11.15.0](https://github.com/simple-icons/simple-icons/tree/11.15.0)，保留原始轮廓，仅显式指定该版本元数据中的品牌色。该图标集合采用 [CC0 1.0](https://github.com/simple-icons/simple-icons/blob/11.15.0/LICENSE.md)；品牌商标归各自权利人所有，参见上游 [DISCLAIMER](https://github.com/simple-icons/simple-icons/blob/11.15.0/DISCLAIMER.md)。

| 平台 | 图标源 | 使用说明 |
| --- | --- | --- |
| iOS | [ios.svg](https://github.com/simple-icons/simple-icons/blob/11.15.0/icons/ios.svg) | iOS 字标 |
| iPadOS | [apple.svg](https://github.com/simple-icons/simple-icons/blob/11.15.0/icons/apple.svg) | Apple 标识，旁边保留 iPadOS 名称 |
| Android / Android Tablet | [android.svg](https://github.com/simple-icons/simple-icons/blob/11.15.0/icons/android.svg) | 共用 Android 标识，由名称区分手机和平板 |
| macOS | [macos.svg](https://github.com/simple-icons/simple-icons/blob/11.15.0/icons/macos.svg) | macOS 字标 |
| Windows | [windows11.svg](https://github.com/simple-icons/simple-icons/blob/11.15.0/icons/windows11.svg) | 四格窗口标识 |
| HarmonyOS | [harmonyos.svg](https://github.com/simple-icons/simple-icons/blob/11.15.0/icons/harmonyos.svg) | HarmonyOS 的 HMOS 标识 |
| Server | 本项目绘制的机架图标 | 服务端适配平台 |
| AI | 本项目绘制的智能节点图标 | AI 适配平台 |
| 自定义 / 未知平台 | 本项目绘制的四格线框 | 通用占位图标，不冒用品牌 |
