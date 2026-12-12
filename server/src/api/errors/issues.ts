import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { clickhouse } from "../../db/clickhouse/clickhouse.js";
import { sql } from "../../db/postgres/postgres.js";
import { getOrCreateSiteSentryKey, rotateSiteSentryKey } from "../../services/errors/errorIngestService.js";
import { resolveTimeWindow, type TimeWindowParams } from "../analytics/utils/timeWindow.js";
import { resolveAiUsersToProfiles } from "../ai/userProfileLink.js";

function buildEventWhere(
  siteId: number,
  query: Record<string, unknown>
): { where: string; params: Record<string, unknown> } {
  const conditions = [`site_id = {siteId:UInt16}`];
  const params: Record<string, unknown> = { siteId };
  const timeWhere = resolveTimeWindow(query as TimeWindowParams).where("timestamp");
  if (timeWhere) {
    conditions.push(timeWhere.replace(/^\s*AND\s+/i, ""));
  }

  if (typeof query.service === "string" && query.service.trim()) {
    conditions.push(`service = {service:String}`);
    params.service = query.service.trim();
  }
  if (typeof query.environment === "string" && query.environment.trim()) {
    conditions.push(`environment = {environment:String}`);
    params.environment = query.environment.trim();
  }
  if (typeof query.release === "string" && query.release.trim()) {
    conditions.push(`release = {release:String}`);
    params.release = query.release.trim();
  }
  if (typeof query.level === "string" && query.level.trim()) {
    conditions.push(`level = {level:String}`);
    params.level = query.level.trim();
  }
  if (typeof query.user_id === "string" && query.user_id.trim()) {
    conditions.push(`user_id = {userId:String}`);
    params.userId = query.user_id.trim();
  }
  if (typeof query.trace_id === "string" && query.trace_id.trim()) {
    conditions.push(`(trace_id = {traceId:String} OR request_id = {traceId:String})`);
    params.traceId = query.trace_id.trim();
  }

  return { where: conditions.join(" AND "), params };
}

export async function getIssuesOverview(
  request: FastifyRequest<{ Params: { siteId: string }; Querystring: Record<string, unknown> }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const { where, params } = buildEventWhere(siteId, request.query);

  const bucket = String(request.query.bucket ?? "hour");
  const bucketExpr =
    bucket === "day"
      ? "toStartOfDay(timestamp)"
      : bucket === "minute"
        ? "toStartOfMinute(timestamp)"
        : "toStartOfHour(timestamp)";

  const [kpiRes, seriesRes, statusCounts, facetsRes] = await Promise.all([
    clickhouse.query({
      query: `
        SELECT
          count() AS total_events,
          uniqExact(issue_id) AS active_issues,
          uniqExactIf(user_id, user_id != '') AS affected_users,
          countIf(level = 'fatal') AS fatal_events,
          countIf(level = 'error') AS error_events,
          countIf(level = 'warning') AS warning_events
        FROM error_events
        WHERE ${where}
      `,
      query_params: params,
      format: "JSONEachRow",
    }),
    clickhouse.query({
      query: `
        SELECT
          formatDateTime(${bucketExpr}, '%Y-%m-%dT%H:%i:%SZ') AS time,
          count() AS events,
          uniqExact(issue_id) AS issues,
          uniqExactIf(user_id, user_id != '') AS users
        FROM error_events
        WHERE ${where}
        GROUP BY time
        ORDER BY time ASC
      `,
      query_params: params,
      format: "JSONEachRow",
    }),
    sql<{ status: string; cnt: string }[]>`
      SELECT status, COUNT(*)::text AS cnt
      FROM error_issues
      WHERE site_id = ${siteId} AND merged_into IS NULL
      GROUP BY status
    `,
    clickhouse.query({
      query: `
        SELECT
          groupUniqArray(50)(service) AS services,
          groupUniqArray(20)(environment) AS environments,
          groupUniqArray(50)(release) AS releases
        FROM error_events
        WHERE site_id = {siteId:UInt16} AND timestamp >= now('UTC') - INTERVAL 30 DAY
      `,
      query_params: { siteId },
      format: "JSONEachRow",
    }),
  ]);

  const kpi = (await kpiRes.json<Record<string, string | number>>())[0] ?? {};
  const series = await seriesRes.json<{ time: string; events: string; issues: string; users: string }>();
  const facets = (await facetsRes.json<{ services?: string[]; environments?: string[]; releases?: string[] }>())[0] ?? {};

  const byStatus: Record<string, number> = { unresolved: 0, regressed: 0, resolved: 0, ignored: 0 };
  for (const row of statusCounts) {
    byStatus[row.status] = Number(row.cnt);
  }

  return reply.send({
    data: {
      total_events: Number(kpi.total_events ?? 0),
      active_issues: Number(kpi.active_issues ?? 0),
      affected_users: Number(kpi.affected_users ?? 0),
      fatal_events: Number(kpi.fatal_events ?? 0),
      error_events: Number(kpi.error_events ?? 0),
      warning_events: Number(kpi.warning_events ?? 0),
      unresolved_issues: byStatus.unresolved + byStatus.regressed,
      regressed_issues: byStatus.regressed,
      resolved_issues: byStatus.resolved,
      ignored_issues: byStatus.ignored,
      time_series: series.map(s => ({
        time: s.time,
        events: Number(s.events),
        issues: Number(s.issues),
        users: Number(s.users),
      })),
      facets: {
        services: (facets.services ?? []).filter(Boolean).sort(),
        environments: (facets.environments ?? []).filter(Boolean).sort(),
        releases: (facets.releases ?? []).filter(Boolean).sort().reverse(),
      },
    },
  });
}

export async function listIssues(
  request: FastifyRequest<{ Params: { siteId: string }; Querystring: Record<string, unknown> }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const statusFilter = typeof request.query.status === "string" ? request.query.status.trim() : "open";
  const search = typeof request.query.search === "string" ? request.query.search.trim() : "";
  const sortBy = typeof request.query.sort_by === "string" ? request.query.sort_by : "last_seen";
  const page = Math.max(1, Number(request.query.page ?? 1));
  const limit = Math.min(100, Math.max(1, Number(request.query.limit ?? 25)));
  const offset = (page - 1) * limit;

  const { where, params } = buildEventWhere(siteId, request.query);
  const hasEventScope =
    Boolean(request.query.service) ||
    Boolean(request.query.environment) ||
    Boolean(request.query.release) ||
    Boolean(request.query.level) ||
    Boolean(request.query.user_id) ||
    Boolean(request.query.trace_id);

  // Pull window stats from ClickHouse
  const statsRes = await clickhouse.query({
    query: `
      SELECT
        issue_id,
        count() AS period_events,
        uniqExactIf(user_id, user_id != '') AS period_users,
        max(timestamp) AS period_last_seen
      FROM error_events
      WHERE ${where}
      GROUP BY issue_id
    `,
    query_params: params,
    format: "JSONEachRow",
  });
  const statsRows = await statsRes.json<{
    issue_id: string;
    period_events: string;
    period_users: string;
    period_last_seen: string;
  }>();
  const statsMap = new Map(
    statsRows.map(r => [
      r.issue_id,
      {
        period_events: Number(r.period_events),
        period_users: Number(r.period_users),
        period_last_seen: r.period_last_seen,
      },
    ])
  );

  // Query Postgres issues
  const allIssues = await sql<
    {
      id: string;
      short_id: string;
      title: string;
      type: string;
      value: string;
      culprit: string;
      level: string;
      platform: string;
      service: string;
      environment: string;
      status: string;
      resolved_in_release: string | null;
      first_release: string | null;
      last_release: string | null;
      first_seen: string;
      last_seen: string;
      event_count: string;
      notes: string;
    }[]
  >`
    SELECT
      id, short_id, title, type, value, culprit, level, platform, service, environment,
      status, resolved_in_release, first_release, last_release, first_seen, last_seen,
      event_count::text, notes
    FROM error_issues
    WHERE site_id = ${siteId} AND merged_into IS NULL
    ORDER BY last_seen DESC
    LIMIT 1000
  `;

  const searchLower = search.toLowerCase();
  const filtered = allIssues
    .filter(issue => {
      if (statusFilter === "open" && issue.status !== "unresolved" && issue.status !== "regressed") return false;
      if (
        statusFilter !== "all" &&
        statusFilter !== "open" &&
        issue.status !== statusFilter
      ) {
        return false;
      }
      if (hasEventScope && !statsMap.has(issue.id)) return false;
      if (searchLower) {
        const hay = `${issue.short_id} ${issue.title} ${issue.culprit} ${issue.service} ${issue.type} ${issue.value}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    })
    .map(issue => {
      const st = statsMap.get(issue.id);
      return {
        ...issue,
        event_count: Number(issue.event_count),
        period_events: st?.period_events ?? 0,
        period_users: st?.period_users ?? 0,
      };
    });

  filtered.sort((a, b) => {
    if (sortBy === "events") return b.period_events - a.period_events || b.event_count - a.event_count;
    if (sortBy === "users") return b.period_users - a.period_users;
    if (sortBy === "first_seen") return Date.parse(b.first_seen) - Date.parse(a.first_seen);
    return Date.parse(b.last_seen) - Date.parse(a.last_seen);
  });

  const totalCount = filtered.length;
  const pageItems = filtered.slice(offset, offset + limit);

  return reply.send({
    data: pageItems,
    totalCount,
    page,
    limit,
  });
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function resolveCrossLinks(
  siteId: number,
  event: { user_id: string; session_id: string; trace_id: string; request_id: string; timestamp: string }
): Promise<{
  replaySessionId: string | null;
  aiTraceId: string | null;
  rybbitUserId: string | null;
}> {
  let replaySessionId: string | null = null;
  let aiTraceId: string | null = null;
  let rybbitUserId: string | null = null;

  try {
    if (event.user_id) {
      const links = await resolveAiUsersToProfiles(siteId, [event.user_id]);
      const linked = links.get(event.user_id);
      rybbitUserId = linked?.rybbit_user_id ?? null;
    }

    // Check matching AI trace
    const traceCandidate = event.trace_id || event.request_id;
    if (traceCandidate) {
      const aiRes = await clickhouse.query({
        query: `
          SELECT trace_id
          FROM ai_observations
          WHERE site_id = {siteId:UInt16} AND trace_id = {traceId:String}
          LIMIT 1
        `,
        query_params: { siteId, traceId: traceCandidate },
        format: "JSONEachRow",
      });
      const aiRows = await aiRes.json<{ trace_id: string }>();
      if (aiRows[0]?.trace_id) aiTraceId = aiRows[0].trace_id;
    }

    // Check matching Session Replay around event timestamp (±10 min)
    if (event.session_id) {
      const repRes = await clickhouse.query({
        query: `
          SELECT session_id
          FROM session_replay_events
          WHERE site_id = {siteId:UInt16} AND session_id = {sessionId:String}
          LIMIT 1
        `,
        query_params: { siteId, sessionId: event.session_id },
        format: "JSONEachRow",
      });
      const repRows = await repRes.json<{ session_id: string }>();
      if (repRows[0]?.session_id) replaySessionId = repRows[0].session_id;
    } else if (rybbitUserId || event.user_id) {
      const uid = rybbitUserId || event.user_id;
      const repRes = await clickhouse.query({
        query: `
          SELECT session_id
          FROM events
          WHERE site_id = {siteId:UInt16}
            AND (user_id = {uid:String} OR identified_user_id = {uid:String})
            AND timestamp >= toDateTime({ts:String}, 'UTC') - INTERVAL 15 MINUTE
            AND timestamp <= toDateTime({ts:String}, 'UTC') + INTERVAL 5 MINUTE
          ORDER BY abs(dateDiff('second', timestamp, toDateTime({ts:String}, 'UTC'))) ASC
          LIMIT 1
        `,
        query_params: { siteId, uid, ts: event.timestamp.slice(0, 19) },
        format: "JSONEachRow",
      });
      const evRows = await repRes.json<{ session_id: string }>();
      if (evRows[0]?.session_id) {
        const hasReplayRes = await clickhouse.query({
          query: `
            SELECT session_id FROM session_replay_events
            WHERE site_id = {siteId:UInt16} AND session_id = {sid:String}
            LIMIT 1
          `,
          query_params: { siteId, sid: evRows[0].session_id },
          format: "JSONEachRow",
        });
        const hr = await hasReplayRes.json<{ session_id: string }>();
        if (hr[0]?.session_id) replaySessionId = hr[0].session_id;
      }
    }
  } catch {
    // Cross-links are best-effort
  }

  return { replaySessionId, aiTraceId, rybbitUserId };
}

export async function getIssueDetail(
  request: FastifyRequest<{ Params: { siteId: string; issueId: string }; Querystring: { eventId?: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const rawId = request.params.issueId;

  const issueRows = await sql<
    {
      id: string;
      short_id: string;
      fingerprint: string;
      title: string;
      type: string;
      value: string;
      culprit: string;
      level: string;
      platform: string;
      service: string;
      environment: string;
      status: string;
      resolved_in_release: string | null;
      first_release: string | null;
      last_release: string | null;
      first_seen: string;
      last_seen: string;
      event_count: string;
      notes: string;
    }[]
  >`
    SELECT
      id, short_id, fingerprint, title, type, value, culprit, level, platform, service,
      environment, status, resolved_in_release, first_release, last_release, first_seen,
      last_seen, event_count::text, notes
    FROM error_issues
    WHERE site_id = ${siteId} AND (id = ${rawId} OR short_id = ${rawId})
    LIMIT 1
  `;

  const issue = issueRows[0];
  if (!issue) {
    return reply.status(404).send({ error: "Issue not found" });
  }

  const [eventsRes, statsRes] = await Promise.all([
    clickhouse.query({
      query: `
        SELECT *
        FROM error_events
        WHERE site_id = {siteId:UInt16} AND issue_id = {issueId:String}
        ORDER BY timestamp DESC
        LIMIT 30
      `,
      query_params: { siteId, issueId: issue.id },
      format: "JSONEachRow",
    }),
    clickhouse.query({
      query: `
        SELECT
          uniqExactIf(user_id, user_id != '') AS affected_users,
          countIf(timestamp >= now('UTC') - INTERVAL 24 HOUR) AS events_24h,
          groupUniqArray(20)(release) AS releases
        FROM error_events
        WHERE site_id = {siteId:UInt16} AND issue_id = {issueId:String}
      `,
      query_params: { siteId, issueId: issue.id },
      format: "JSONEachRow",
    }),
  ]);

  const rawEvents = await eventsRes.json<Record<string, any>>();
  const stats = (await statsRes.json<{ affected_users?: string; events_24h?: string; releases?: string[] }>())[0] ?? {};

  const selectedRaw =
    (request.query.eventId ? rawEvents.find(e => e.event_id === request.query.eventId) : null) ?? rawEvents[0] ?? null;

  const formatEvent = (ev: Record<string, any>) => ({
    event_id: ev.event_id,
    timestamp: ev.timestamp,
    level: ev.level,
    platform: ev.platform,
    service: ev.service,
    environment: ev.environment,
    release: ev.release,
    type: ev.type,
    value: ev.value,
    title: ev.title,
    culprit: ev.culprit,
    route: ev.route,
    http_method: ev.http_method,
    http_status: ev.http_status,
    user_id: ev.user_id,
    session_id: ev.session_id,
    trace_id: ev.trace_id,
    request_id: ev.request_id,
    sdk_name: ev.sdk_name,
    sdk_version: ev.sdk_version,
    tags: safeJsonParse<Record<string, string>>(ev.tags, {}),
    contexts: safeJsonParse<Record<string, unknown>>(ev.contexts, {}),
    extra: safeJsonParse<Record<string, unknown>>(ev.extra, {}),
    breadcrumbs: safeJsonParse<unknown[]>(ev.breadcrumbs, []),
    frames: safeJsonParse<unknown[]>(ev.frames, []),
    request: safeJsonParse<Record<string, unknown>>(ev.request, {}),
  });

  const links = selectedRaw ? await resolveCrossLinks(siteId, selectedRaw as any) : { replaySessionId: null, aiTraceId: null, rybbitUserId: null };

  return reply.send({
    data: {
      issue: {
        ...issue,
        event_count: Number(issue.event_count),
        fingerprint: safeJsonParse<string[]>(issue.fingerprint, []),
        affected_users: Number(stats.affected_users ?? 0),
        events_24h: Number(stats.events_24h ?? 0),
        releases: (stats.releases ?? []).filter(Boolean),
      },
      event: selectedRaw ? formatEvent(selectedRaw) : null,
      links,
      recent_events: rawEvents.map(ev => ({
        event_id: ev.event_id,
        timestamp: ev.timestamp,
        release: ev.release,
        environment: ev.environment,
        user_id: ev.user_id,
        route: ev.route,
        http_status: ev.http_status,
      })),
    },
  });
}

const updateIssueSchema = z.object({
  status: z.enum(["unresolved", "resolved", "ignored", "regressed"]).optional(),
  resolved_in_release: z.string().max(160).nullable().optional(),
  notes: z.string().max(4000).optional(),
});

export async function updateIssue(
  request: FastifyRequest<{ Params: { siteId: string; issueId: string }; Body: unknown }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const issueId = request.params.issueId;
  const parsed = updateIssueSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.status(400).send({ error: parsed.error.flatten() });
  }

  const { status, resolved_in_release, notes } = parsed.data;
  const rows = await sql<{ id: string; status: string; resolved_in_release: string | null; notes: string }[]>`
    UPDATE error_issues
    SET
      status = COALESCE(${status ?? null}, status),
      resolved_in_release = CASE
        WHEN ${resolved_in_release !== undefined} THEN ${resolved_in_release ?? null}
        WHEN ${status === "resolved"} THEN COALESCE(last_release, resolved_in_release)
        WHEN ${status === "unresolved"} THEN NULL
        ELSE resolved_in_release
      END,
      notes = COALESCE(${notes ?? null}, notes),
      updated_at = NOW()
    WHERE site_id = ${siteId} AND (id = ${issueId} OR short_id = ${issueId})
    RETURNING id, status, resolved_in_release, notes
  `;

  if (!rows[0]) return reply.status(404).send({ error: "Issue not found" });
  return reply.send({ data: rows[0] });
}

const mergeIssuesSchema = z.object({
  primary_id: z.string().min(1),
  secondary_ids: z.array(z.string().min(1)).min(1).max(50),
});

export async function mergeIssues(
  request: FastifyRequest<{ Params: { siteId: string }; Body: unknown }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const parsed = mergeIssuesSchema.safeParse(request.body);
  if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

  const { primary_id, secondary_ids } = parsed.data;
  const targets = secondary_ids.filter(id => id !== primary_id);
  if (targets.length === 0) return reply.status(400).send({ error: "Nothing to merge" });

  const merged = await sql.begin(async tx => {
    const primary = await tx<{ id: string }[]>`
      SELECT id FROM error_issues WHERE site_id = ${siteId} AND id = ${primary_id} AND merged_into IS NULL FOR UPDATE
    `;
    if (!primary[0]) return null;

    const secondaries = await tx<{ id: string; event_count: string; first_seen: string; last_seen: string }[]>`
      SELECT id, event_count::text, first_seen, last_seen
      FROM error_issues
      WHERE site_id = ${siteId} AND id = ANY(${targets}) AND merged_into IS NULL
      FOR UPDATE
    `;
    if (secondaries.length === 0) return { primary_id, merged_count: 0 };

    const addCount = secondaries.reduce((sum, s) => sum + Number(s.event_count), 0);
    const minFirst = secondaries.reduce(
      (min, s) => (Date.parse(s.first_seen) < Date.parse(min) ? s.first_seen : min),
      secondaries[0].first_seen
    );
    const maxLast = secondaries.reduce(
      (max, s) => (Date.parse(s.last_seen) > Date.parse(max) ? s.last_seen : max),
      secondaries[0].last_seen
    );

    await tx`
      UPDATE error_issues
      SET merged_into = ${primary_id}, updated_at = NOW()
      WHERE site_id = ${siteId} AND id = ANY(${secondaries.map(s => s.id)})
    `;

    await tx`
      UPDATE error_issues
      SET
        event_count = event_count + ${addCount},
        first_seen = LEAST(first_seen, ${new Date(minFirst)}),
        last_seen = GREATEST(last_seen, ${new Date(maxLast)}),
        updated_at = NOW()
      WHERE id = ${primary_id}
    `;

    return { primary_id, merged_count: secondaries.length };
  });

  if (!merged) return reply.status(404).send({ error: "Primary issue not found" });
  return reply.send({ data: merged });
}

export async function getSiteSentryDsn(
  request: FastifyRequest<{ Params: { siteId: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const publicKey = await getOrCreateSiteSentryKey(siteId);
  const proto = String(request.headers["x-forwarded-proto"] || request.protocol || "http");
  const host = String(request.headers["x-forwarded-host"] || request.headers.host || "localhost:3001");
  const dsn = `${proto}://${publicKey}@${host}/${siteId}`;
  return reply.send({
    data: {
      site_id: siteId,
      public_key: publicKey,
      dsn,
      envelope_url: `${proto}://${host}/api/${siteId}/envelope/`,
    },
  });
}

export async function rotateSiteSentryDsn(
  request: FastifyRequest<{ Params: { siteId: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const publicKey = await rotateSiteSentryKey(siteId);
  const proto = String(request.headers["x-forwarded-proto"] || request.protocol || "http");
  const host = String(request.headers["x-forwarded-host"] || request.headers.host || "localhost:3001");
  return reply.send({
    data: {
      site_id: siteId,
      public_key: publicKey,
      dsn: `${proto}://${publicKey}@${host}/${siteId}`,
      envelope_url: `${proto}://${host}/api/${siteId}/envelope/`,
    },
  });
}
