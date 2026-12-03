import { workflowProfile } from "./workflow-profiles.js";
import { PROJECT_BUSINESSES } from "./project-business.js";
import { supportsProgressStatus } from "./types.js";
import type { TaskQueryScope } from "./task-catalog.js";
import { TASK_TYPES } from "./task-types.js";

// Stage predicates are generated from the same profiles as domain advancement.
const executionStageSql = `(CASE COALESCE(project.data->>'business', 'app') ${PROJECT_BUSINESSES.map(({ id }) =>
  `WHEN '${id}' THEN progress->>'currentProgress' IN (${workflowProfile(id).stages.filter(stage => supportsProgressStatus(stage.id)).map(stage => `'${stage.id}'`).join(',')})`).join(' ')} ELSE false END)`;
const reportsSql = "COALESCE(project.data->>'business', 'app') = 'app'";

/** Only currently linked platforms contribute to task status, counts and filters. */
function taskFactsSql(targets?: string): string {
  const focus = targets ? `target_id = ANY(${targets}::text[]) AND ` : "";
  return `SELECT c.id, c.project_id, c.data,
  COALESCE(c.data->>'archivedAt', '') <> '' AS archived,
  jsonb_array_length(c.data->'linkedTargets') > 0 AND COALESCE(p.completed, false) AS completed,
  COALESCE(p.blocked, false) AS blocked, COALESCE(p.paused, false) AS paused,
  COALESCE(p.ready, false) AS ready, COALESCE(p.awaiting_review, false) AS awaiting_review,
  COALESCE(p.ready_to_launch, false) AS ready_to_launch, COALESCE(p.preparation, false) AS preparation
FROM release_testing_candidates c
LEFT JOIN release_testing_projects project ON project.id = c.project_id
CROSS JOIN LATERAL (
  SELECT bool_and(COALESCE(progress->>'currentProgress' = 'release-flow' AND progress->>'releaseState' = 'launched', false)) AS completed,
    bool_or(${focus}${executionStageSql} AND (progress->>'progressStatus' = 'blocked'
      OR progress->>'progressStatus' = 'completed' AND jsonb_array_length(COALESCE(progress->'blockers', '[]'::jsonb)) > 0)) AS blocked,
    bool_or(${focus}${executionStageSql} AND progress->>'progressStatus' = 'paused') AS paused,
    bool_or(${focus}${executionStageSql}
      AND progress->>'progressStatus' = 'completed' AND jsonb_array_length(progress->'blockers') = 0) AS ready,
    bool_or(${focus}${reportsSql} AND progress->>'currentProgress' = 'release-flow' AND progress->>'releaseState' = 'pending-signature') AS awaiting_review,
    bool_or(${focus}progress->>'currentProgress' = 'release-flow' AND progress->>'releaseState' = 'pending-release') AS ready_to_launch,
    bool_or(${focus}${reportsSql} AND progress->>'currentProgress' = 'release-flow' AND progress->>'releaseState' = 'report-preparation') AS preparation
  FROM (SELECT target_id, c.data->'targetProgress'->target_id AS progress FROM jsonb_array_elements_text(c.data->'linkedTargets') AS links(target_id)) linked
) p`;
}
export const TASK_FACTS_SQL = taskFactsSql();

export function taskPageSql(scope: TaskQueryScope): { text: string; values: unknown[] } {
  const values: unknown[] = [];
  const bind = (value: unknown) => { values.push(value); return `$${values.length}`; };
  const { query } = scope;
  const targetParam = scope.targetIds ? bind(scope.targetIds) : undefined;
  const owner = `COALESCE(data->'assignees'->>'ownerId', '') = ANY(${bind(scope.actorOwnerIds)}::text[])`;
  const unassigned = `COALESCE(data->'assignees'->>'ownerId', '') = ''`;
  const actionable = `NOT archived AND ((${bind(scope.administrator)}::boolean AND ((NOT completed AND ${unassigned}) OR awaiting_review OR ready_to_launch)) OR ((${owner}) AND (blocked OR paused OR ready OR preparation)))`;
  const view = { active: "NOT archived AND NOT completed", history: "NOT archived AND completed", archived: "archived", all: "NOT archived", actionable,
    attention: `NOT archived AND ${query.attention ? query.attention : "(blocked OR paused OR ready)"}` };
  const where = ["true"];
  if (scope.projectIds) where.push(`project_id = ANY(${bind(scope.projectIds)}::text[])`);
  if (targetParam) where.push(`data->'linkedTargets' ?| ${targetParam}::text[]`);
  if (query.ownerId) where.push(`data->'assignees'->>'ownerId' = ${bind(query.ownerId)}`);
  if (query.unassigned) where.push(unassigned);
  if (query.mine) where.push(`(${owner})`);
  if (query.priority) where.push(`data->>'priority' = ${bind(query.priority)}`);
  if (query.q) where.push(`strpos(lower(id || E'\n' || (data->>'title')), lower(${bind(query.q)})) > 0`);
  if (query.stage) where.push(`EXISTS (SELECT 1 FROM jsonb_array_elements_text(data->'linkedTargets') target_id
    WHERE ${targetParam ? `target_id = ANY(${targetParam}::text[]) AND ` : ""}CASE WHEN data->'targetProgress'->target_id->>'currentProgress' = 'release-flow' THEN data->'targetProgress'->target_id->>'releaseState' ELSE data->'targetProgress'->target_id->>'currentProgress' END = ${bind(query.stage)})`);
  const order = { manual: "COALESCE((data->>'sortOrder')::double precision, 9007199254740991), data->>'createdAt', id",
    updated: "data->>'updatedAt' DESC, data->>'createdAt', id", created: "data->>'createdAt' DESC, id", priority: "data->>'priority', data->>'createdAt', id" }[query.sort];
  const typeFilter = query.taskType ? `data->>'taskType' = ${bind(query.taskType)}` : "true";
  const typeCounts = TASK_TYPES.map(type => `${bind(type)}::text, count(*) FILTER (WHERE data->>'taskType' = ${bind(type)})`).join(", ");
  const pageSize = bind(query.pageSize), page = bind(query.page);
  return { values, text: `WITH source AS (${taskFactsSql(targetParam)}), scoped AS (SELECT * FROM source WHERE ${where.join(" AND ")}),
    type_totals AS (SELECT jsonb_build_object(${typeCounts}) AS "taskTypeCounts" FROM scoped WHERE ${view[query.view]}),
    filtered AS (SELECT * FROM scoped WHERE ${typeFilter}),
    totals AS (SELECT jsonb_build_object(${Object.entries(view).map(([key, expression]) => `'${key}', count(*) FILTER (WHERE ${expression})`).join(", ")}) AS counts,
      (count(*) FILTER (WHERE (${actionable}) AND data->>'priority' = 'P0'))::int AS "actionableP0Count",
      jsonb_build_object('all', count(*) FILTER (WHERE NOT archived AND (blocked OR paused OR ready)), 'blocked', count(*) FILTER (WHERE NOT archived AND blocked), 'paused', count(*) FILTER (WHERE NOT archived AND paused), 'ready', count(*) FILTER (WHERE NOT archived AND ready)) AS "attentionCounts" FROM filtered),
    bounds AS (SELECT counts, "attentionCounts", "actionableP0Count", (counts->>'${query.view}')::int AS total,
      LEAST(${page}::int, GREATEST(1, ceil((counts->>'${query.view}')::numeric / ${pageSize}::int)::int)) AS page FROM totals),
    selected AS (SELECT data - ARRAY['requirement','submissions','testing','selfTesting','stageCorrections','attachmentRevisions','attachmentRevision','submissionAttachmentId']::text[] AS item
      FROM filtered WHERE ${view[query.view]} ORDER BY ${order}
      LIMIT ${pageSize}::int OFFSET (SELECT (page - 1) * ${pageSize}::int FROM bounds))
    SELECT COALESCE((SELECT jsonb_agg(item) FROM selected), '[]'::jsonb) AS items, total, page, ${pageSize}::int AS "pageSize", counts, "attentionCounts", "actionableP0Count", "taskTypeCounts" FROM bounds CROSS JOIN type_totals` };
}
