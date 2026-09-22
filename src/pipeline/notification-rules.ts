import type { NotificationRule } from "../notifications/types.js";
import { formatPipelineFailure } from "../release-formatter.js";
import type { PipelineFailurePayload } from "../events/pipeline.js";

export function pipelineNotificationRules(): NotificationRule[] {
  return [{ id: "pipeline-failure-to-dingtalk", name: "NEEWER 流水线失败通知", eventTypes: ["pipeline"], sources: ["gitlab"],
    channels: ["dingtalk"], dedupWindowMs: 5 * 60 * 1000,
    render: event => formatPipelineFailure(event.payload as PipelineFailurePayload) }];
}
