import type { PersonalTaskFacts } from "../work-facts/task-activity.js";
import type { WorkflowDefinition } from "../workflows/types.js";
import { WorkflowError } from "../workflows/types.js";
import { exact, object } from "../workflows/validation.js";
import { validDate } from "./model.js";
import { OVERTIME_DRAFT_INSTRUCTIONS } from "./draft-prompt.js";

export const OVERTIME_WORKFLOW = "overtime.draft";
export function draftDay(value: unknown) {
  if (typeof value !== "string" || !validDate(value) || value === "9999-12-31") throw new WorkflowError("invalid_date");
  const start = new Date(`${value}T00:00:00+08:00`).getTime();
  return { date: value, from: new Date(start).toISOString(), until: new Date(start + 86_400_000).toISOString() };
}
export function overtimeDraftWorkflow(facts: PersonalTaskFacts): WorkflowDefinition {
  return {
    id: OVERTIME_WORKFLOW, version: "1", mode: "draft", permissions: ["overtime:read", "management:read"], allowedActions: [],
    instructions: OVERTIME_DRAFT_INSTRUCTIONS,
    parseInput(value) { const raw = object(value); exact(raw, ["date"]); return { date: draftDay(raw.date).date }; },
    async collect(input, context) {
      const day = draftDay(input.date);
      if (day.from !== context.scope.from || day.until !== context.scope.until) throw new WorkflowError("invalid_scope");
      const result = await facts.read(context.principal.id, day.from, day.until);
      if (!result.length) throw new WorkflowError("no_work_facts", 422);
      return result;
    },
    parseContent(value) {
      const raw = object(value); exact(raw, ["content", "outcome"]);
      for (const field of ["content", "outcome"] as const) {
        if (typeof raw[field] !== "string" || !raw[field].trim() || raw[field].length > 2000) throw new WorkflowError("invalid_model_output");
      }
      return { content: (raw.content as string).trim(), outcome: (raw.outcome as string).trim() };
    },
    // Draft generation has no business write action. A person reviews the text before saving.
    async isCurrent() { return true; },
  };
}
