import type { SqlExecutor } from "../storage/database.js";
import { bugLink, mask, summary, withRate, type HistoryItem, type HistoryPage } from "./iris-history.js";

// Evaluate expiration at read time, including tasks that have never been polled.
const range = `SELECT submission_id, received_at,
    jsonb_strip_nulls(jsonb_build_object('groupId', coalesce(group_id, submission_id), 'restartReason', restart_reason)) ||
    CASE WHEN expires_at <= now() AND detail->>'status' = '待确认'
      THEN detail || '{"status":"已过期"}'::jsonb ELSE detail END AS item
  FROM zentao_submission_stats
  WHERE received_at >= $1::timestamptz AND received_at < $2::timestamptz
    AND ($3::text IS NULL OR submission_source = $3)`;

function display(item: HistoryItem): HistoryItem {
  return { ...item, title: mask(item.title).slice(0, 120), bugUrl: bugLink(item.bugId, item.bugUrl) };
}

export async function readHistory(db: SqlExecutor, since: string, until?: string, mode?: string | null) {
  const result = await db.query<{ item: HistoryItem }>(range, [since || "-infinity", until ?? "infinity", mode || null]);
  return result.rows.map(row => display(row.item));
}

type Counts = Pick<HistoryPage, "total" | "confirmed" | "automatic" | "pending" | "expired" | "failed" | "reanalysisCount"
  | "independent" | "converted" | "restartedAfterFailure" | "restartedAfterExpiry">;
interface PageRow {
  totals: Counts & Pick<HistoryPage, "averageMs" | "creationFailed">;
  users: (Counts & { key: string; name: string; account?: string })[] | null;
  projects: string[] | null;
  failures: HistoryPage["failures"] | null;
  items: HistoryItem[] | null;
  page: number;
}

export async function readHistoryPage(db: SqlExecutor, since: string, until: string | undefined,
  query: URLSearchParams): Promise<HistoryPage> {
  const mode = query.get("mode") || null;
  // Free text must match the exact masked title and diagnostic allowlist used by the UI.
  if (query.get("q")?.trim()) return summary(await readHistory(db, since, until, mode), query);
  const requested = Math.min(2147483647, Math.max(1, Math.floor(Number(query.get("page"))) || 1));
  const result = await db.query<PageRow>(`WITH scoped AS MATERIALIZED (${range}),
    filtered AS MATERIALIZED (
      SELECT *, item->>'submitterKey' AS person, item->>'status' AS status,
        item->>'creationMode' AS creation, item->>'failure' AS failure
      FROM scoped WHERE ($4::text IS NULL OR item->>'status' = $4)
        AND ($5::text IS NULL OR item->>'submitterKey' = $5)
        AND ($6::text IS NULL OR item->>'creationMode' = $6)
        AND ($7::text IS NULL OR item->>'project' = $7)
        AND ($9::text IS NULL OR item->>'groupId' = $9)
    ), grouped AS (
      SELECT person, count(*) AS total,
        count(DISTINCT item->>'groupId') AS independent,
        count(DISTINCT item->>'groupId') FILTER (WHERE creation IS NOT NULL) AS converted,
        count(*) FILTER (WHERE item->>'restartReason' = 'failed') AS "restartedAfterFailure",
        count(*) FILTER (WHERE item->>'restartReason' = 'expired') AS "restartedAfterExpiry",
        coalesce(sum((item->>'reanalysisCount')::integer), 0) AS "reanalysisCount",
        count(*) FILTER (WHERE creation = 'confirmed') AS confirmed,
        count(*) FILTER (WHERE creation = 'automatic') AS automatic,
        count(*) FILTER (WHERE status = '待确认') AS pending,
        count(*) FILTER (WHERE status = '已过期') AS expired,
        count(*) FILTER (WHERE status = '失败') AS failed,
        count(*) FILTER (WHERE (item->>'creationFailed')::boolean) AS "creationFailed",
        round(avg((item->>'duration')::bigint)) AS "averageMs"
      FROM filtered GROUP BY GROUPING SETS ((), (person))
    ), names AS (
      SELECT DISTINCT ON (person) person, item->>'submitterAccount' AS account,
        coalesce(item->>'submitterName', item->>'submitterAccount', '未知用户') AS name
      FROM filtered ORDER BY person, received_at DESC, submission_id
    ), bounds AS (
      SELECT to_jsonb(g) - 'person' AS totals,
        least($8::integer, greatest(1, ceil(total / 15.0)::integer)) AS page
      FROM grouped g WHERE person IS NULL
    )
    SELECT totals, page,
      (SELECT jsonb_agg((to_jsonb(g) - 'person' - 'creationFailed' - 'averageMs') ||
        jsonb_strip_nulls(jsonb_build_object('key', person, 'name', name, 'account', account)))
        FROM grouped g JOIN names USING (person)) AS users,
      (SELECT jsonb_agg(DISTINCT item->>'project') FROM scoped) AS projects,
      (SELECT jsonb_agg(jsonb_build_array(failure, n) ORDER BY n DESC, latest DESC, failure)
        FROM (SELECT failure, count(*) n, max(received_at) latest FROM filtered
          WHERE failure IS NOT NULL GROUP BY failure) reasons) AS failures,
      (SELECT jsonb_agg(item ORDER BY received_at DESC, submission_id)
        FROM (SELECT * FROM filtered ORDER BY received_at DESC, submission_id
          LIMIT 15 OFFSET (SELECT (page - 1)::bigint * 15 FROM bounds)) rows_page) AS items
    FROM bounds`, [since || "-infinity", until ?? "infinity", mode, query.get("status") || null,
    query.get("submitter") || null, query.get("creationMode") || null, query.get("project") || null, requested, query.get("groupId") || null]);
  const { totals, users, projects, failures, items, page } = result.rows[0]!;
  const people = (users ?? []).sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
  return { ...withRate(totals), created: totals.automatic + totals.confirmed, projects: (projects ?? []).sort(),
    userCount: people.filter(row => row.key !== "unknown").length, users: people.map(withRate),
    failures: failures ?? [], items: (items ?? []).map(display), page };
}
