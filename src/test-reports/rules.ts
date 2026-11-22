import type { ReportRuleSet } from "./types.js";

export function createNeewerHomeRuleSet(timestamp = "2026-11-19T00:00:00.000Z"): ReportRuleSet {
  return {
    id: "neewer-home-app-v2.1.8-v2.2.4",
    projectName: "Neewer Home",
    zentaoProductId: 18,
    templateId: "neewer-test-report-v2",
    version: 1,
    enabled: true,
    title: "NEEWER Home 测试报告",
    testType: "APP 端测试",
    clientVersions: ["Android V2.1.8", "iOS V2.2.4"],
    sourceDocumentName: "NEEWER_HOME_APP_V2.1.8_V2.2.4_测试报告.docx",
    versionContentSource: "requirements-document",
    versionContents: [
      { title: "APP 分渠道拆分登录注册、修改密码、绑定关系等相关 API", conclusion: "评估通过", source: "requirements" },
      { title: "新增 NF10 设备（定时任务、混合模式、OTA、场景控制等）", conclusion: "评估通过", source: "requirements" },
      { title: "Neewer Home 用户中心账号支持在多平台登录", conclusion: "评估通过", source: "requirements" },
    ],
    regressionScopeSource: "settings",
    regressionScope: [
      { module: "安装启动", points: "安装、升级覆盖、启动、前后台切换" },
      { module: "账号体系", points: "注册、登录、第三方授权、绑定/解绑、修改密码、注销账号" },
      { module: "设备链路", points: "设备发现、配网、绑定、解绑、设备列表与状态同步" },
      { module: "核心控制", points: "开关、亮度、色温、颜色、模式切换、状态回显" },
      { module: "群控", points: "群组控制、群控定时、群控日志" },
      { module: "系统消息", points: "社区消息通知、系统消息通知、邀请消息、固件 OTA 消息" },
      { module: "场景与数据", points: "DIY、场景、收藏、预设、跨端同步、历史记录" },
      { module: "异常场景", points: "弱网、断网、权限拒绝、接口异常、失败提示" },
      { module: "版本差异", points: "Android、iOS、国内版本、海外版本差异验证" },
    ],
    riskWarnings: [
      "Neewer Home 用户中心数据前期设计嵌套逻辑较复杂，测试环境中每次后端发版都可能引发逻辑冲突。请开发部署生产环境时严格核对，避免生产环境出现突发状况。",
    ],
    compatibilityTargets: [
      { platform: "ios", deviceType: "苹果", model: "iPhone 14 Pro", systemVersion: "iOS 18.7.1", enabled: true },
      { platform: "ios", deviceType: "苹果", model: "iPhone 13", systemVersion: "iOS 26.1", enabled: true },
      { platform: "android", deviceType: "谷歌", model: "Pixel 7 Pro", systemVersion: "Android 15", enabled: true },
      { platform: "android", deviceType: "Vivo", model: "X30 Pro", systemVersion: "Android 10", enabled: true },
      { platform: "ios", deviceType: "苹果", model: "iPhone 12 Mini", systemVersion: "iOS 17.6.1", enabled: true },
      { platform: "android", deviceType: "谷歌", model: "Pixel 7 Pro", systemVersion: "Android 16", enabled: true },
    ],
    unresolvedBugStatuses: ["active"],
    defaultConclusion: "allowed-with-changes",
    defaultReviewText: "原则允许发布，需要结合未解决 BUG 和兼容性结果进行最终复核。",
    sourceDocumentCounts: { unresolvedBugs: 3, defectTotal: 34 },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function defaultRuleSets(timestamp?: string): ReportRuleSet[] {
  return [createNeewerHomeRuleSet(timestamp)];
}
