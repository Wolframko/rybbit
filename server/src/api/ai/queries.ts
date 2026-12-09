import type { FastifyReply, FastifyRequest } from "fastify";
import type { TimeBucket } from "@rybbit/shared";
import {
  analyticsRoute,
  getPaginationStatements,
  runAnalyticsQuery,
  runPaginatedQuery,
  type QuerySpec,
} from "../analytics/utils/analyticsQuery.js";
import { resolveTimeWindow, type TimeWindowParams } from "../analytics/utils/timeWindow.js";
import { resolveAiUsersToProfiles, resolveUserFilterAliases } from "./userProfileLink.js";

export interface AiFilterQuery extends TimeWindowParams {
  model?: string;
  provider?: string;
  scope?: "runs" | "gpu" | "all";
  user_id?: string;
  user_ids?: string[];
  status?: string;
  session_id?: string;
  search?: string;
  bucket?: TimeBucket;
  sort_by?: string;
  sort_dir?: string;
  limit?: number | string;
  page?: number | string;
}

const STANDALONE_INFERENCE_EXPR = "(service_name = 'strata-inference' AND parent_span_id = '')";

function applyScopeWhere(where: string, query: AiFilterQuery): { scopedWhere: string; isGpuScope: boolean } {
  const isGpuScope = query.scope === "gpu" || query.provider?.trim() === "strata-gpu";
  if (query.scope === "all") {
    return { scopedWhere: where, isGpuScope: false };
  }
  if (isGpuScope) {
    if (query.provider?.trim()) {
      return { scopedWhere: where, isGpuScope: true };
    }
    return { scopedWhere: `${where} AND ${STANDALONE_INFERENCE_EXPR}`, isGpuScope: true };
  }
  // Default "runs" scope excludes standalone engine spans so agent runs/tokens/durations are never double-counted.
  return { scopedWhere: `${where} AND NOT ${STANDALONE_INFERENCE_EXPR}`, isGpuScope: false };
}

const VALID_BUCKETS = new Set<TimeBucket>([
  "minute",
  "five_minutes",
  "ten_minutes",
  "fifteen_minutes",
  "hour",
  "day",
  "week",
  "month",
  "year",
]);

function resolveBucket(bucket: string | undefined): TimeBucket {
  if (bucket && VALID_BUCKETS.has(bucket as TimeBucket)) {
    return bucket as TimeBucket;
  }
  return "hour";
}

function buildAiFilters(
  siteId: number,
  query: AiFilterQuery
): { where: string; params: Record<string, unknown>; timeWindow: ReturnType<typeof resolveTimeWindow> } {
  const timeWindow = resolveTimeWindow(query);
  const clauses: string[] = ["site_id = {siteId:UInt16}"];
  const params: Record<string, unknown> = { siteId };

  const timeWhere = timeWindow.where("start_time");
  if (timeWhere) {
    clauses.push(timeWhere.replace(/^\s*AND\s+/i, ""));
  }

  if (query.model && query.model.trim()) {
    clauses.push("model = {model:String}");
    params.model = query.model.trim();
  }
  if (query.provider && query.provider.trim()) {
    clauses.push("provider = {provider:String}");
    params.provider = query.provider.trim();
  }
  const resolvedUserIds = query.user_ids?.map(id => id.trim()).filter(Boolean) ?? [];
  if (resolvedUserIds.length > 1) {
    clauses.push("user_id IN {userIds:Array(String)}");
    params.userIds = resolvedUserIds;
  } else if (resolvedUserIds.length === 1) {
    clauses.push("user_id = {userId:String}");
    params.userId = resolvedUserIds[0];
  } else if (query.user_id && query.user_id.trim()) {
    clauses.push("user_id = {userId:String}");
    params.userId = query.user_id.trim();
  }
  if (query.session_id && query.session_id.trim()) {
    clauses.push("session_id = {sessionId:String}");
    params.sessionId = query.session_id.trim();
  }
  if (query.status && ["ok", "warning", "error"].includes(query.status)) {
    clauses.push("status_code = {status:String}");
    params.status = query.status;
  }
  if (query.search && query.search.trim()) {
    clauses.push(
      "(positionCaseInsensitive(trace_id, {search:String}) > 0 OR positionCaseInsensitive(name, {search:String}) > 0 OR positionCaseInsensitive(trace_name, {search:String}) > 0 OR positionCaseInsensitive(user_id, {search:String}) > 0 OR positionCaseInsensitive(model, {search:String}) > 0 OR positionCaseInsensitive(status_message, {search:String}) > 0)"
    );
    params.search = query.search.trim();
  }

  return { where: clauses.join(" AND "), params, timeWindow };
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function nullableNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function buildAiOverviewQuery(siteId: number, query: AiFilterQuery): QuerySpec {
  const { where, params } = buildAiFilters(siteId, query);
  const { scopedWhere } = applyScopeWhere(where, query);
  const sql = `
    WITH trace_rollups AS (
      SELECT
        trace_id,
        maxIf(duration_ms, parent_span_id = '') AS root_duration_ms,
        greatest(toFloat64(dateDiff('millisecond', min(start_time), max(end_time))), max(duration_ms)) AS span_wall_ms,
        countIf(status_code = 'error' AND observation_type != 'tool') > 0 AS has_error
      FROM ai_observations
      WHERE ${scopedWhere}
      GROUP BY trace_id
    ),
    span_stats AS (
      SELECT
        uniqExact(trace_id) AS traces,
        uniqExactIf(user_id, user_id != '') AS unique_users,
        count() AS total_spans,
        countIf(observation_type = 'generation') AS generations,
        countIf(observation_type = 'tool') AS tool_calls,
        countIf(status_code = 'error') AS error_spans,
        countIf(observation_type = 'generation' AND status_code = 'error') AS error_generations,
        countIf(observation_type = 'tool' AND status_code = 'error') AS error_tools,
        sumIf(input_tokens, observation_type = 'generation') AS input_tokens,
        sumIf(output_tokens, observation_type = 'generation') AS output_tokens,
        sumIf(cache_read_tokens, observation_type = 'generation') AS cache_read_tokens,
        sumIf(cache_write_tokens, observation_type = 'generation') AS cache_write_tokens,
        sumIf(reasoning_tokens, observation_type = 'generation') AS reasoning_tokens,
        sumIf(total_tokens, observation_type = 'generation') AS total_tokens,
        sumIf(draft_tokens, observation_type = 'generation') AS draft_tokens,
        sumIf(draft_accepted_tokens, observation_type = 'generation') AS draft_accepted_tokens,
        sum(cost_usd) AS cost_usd,
        avgIf(duration_ms, observation_type = 'generation') AS avg_generation_ms,
        quantileIf(0.95)(duration_ms, observation_type = 'generation') AS p95_generation_ms,
        avgIf(ttft_ms, observation_type = 'generation' AND ttft_ms IS NOT NULL) AS avg_ttft_ms,
        quantileIf(0.95)(ttft_ms, observation_type = 'generation' AND ttft_ms IS NOT NULL) AS p95_ttft_ms,
        sumIf(duration_ms, observation_type = 'generation') AS total_generation_ms,
        sumIf(duration_ms, observation_type = 'generation' AND (prefill_ms IS NOT NULL OR decode_ms IS NOT NULL)) AS profiled_generation_ms,
        sumIf(coalesce(prefill_ms, 0), observation_type = 'generation') AS total_prefill_ms,
        sumIf(coalesce(decode_ms, 0), observation_type = 'generation') AS total_decode_ms,
        sumIf(coalesce(overhead_ms, 0), observation_type = 'generation') AS total_overhead_ms,
        sumIf(coalesce(guardrails_ms, 0), observation_type = 'generation') AS total_guardrails_ms,
        sumIf(coalesce(queue_ms, 0), observation_type = 'generation') AS total_queue_ms,
        sumIf(duration_ms, observation_type = 'tool') AS total_tool_ms,
        sumIf(duration_ms, observation_type = 'span' AND name = 'workspace start') AS total_launch_ms,
        avgIf(prefill_tok_s, observation_type = 'generation' AND prefill_tok_s IS NOT NULL) AS avg_prefill_tok_s,
        avgIf(decode_tok_s, observation_type = 'generation' AND decode_tok_s IS NOT NULL) AS avg_decode_tok_s,
        countIf(observation_type = 'generation' AND (prefill_ms IS NOT NULL OR decode_ms IS NOT NULL)) AS profiled_generations
      FROM ai_observations
      WHERE ${scopedWhere}
    ),
    gpu_stats AS (
      SELECT
        countIf(observation_type = 'generation' AND (prefill_ms IS NOT NULL OR decode_ms IS NOT NULL)) AS gpu_profiled_generations,
        sumIf(duration_ms, observation_type = 'generation' AND (prefill_ms IS NOT NULL OR decode_ms IS NOT NULL)) AS gpu_profiled_generation_ms,
        sumIf(coalesce(prefill_ms, 0), observation_type = 'generation' AND (prefill_ms IS NOT NULL OR decode_ms IS NOT NULL)) AS gpu_prefill_ms,
        sumIf(coalesce(decode_ms, 0), observation_type = 'generation' AND (prefill_ms IS NOT NULL OR decode_ms IS NOT NULL)) AS gpu_decode_ms,
        sumIf(coalesce(overhead_ms, 0), observation_type = 'generation' AND (prefill_ms IS NOT NULL OR decode_ms IS NOT NULL)) AS gpu_overhead_ms,
        avgIf(prefill_tok_s, observation_type = 'generation' AND prefill_tok_s IS NOT NULL) AS gpu_avg_prefill_tok_s,
        avgIf(decode_tok_s, observation_type = 'generation' AND decode_tok_s IS NOT NULL) AS gpu_avg_decode_tok_s,
        sumIf(draft_tokens, observation_type = 'generation') AS gpu_draft_tokens,
        sumIf(draft_accepted_tokens, observation_type = 'generation') AS gpu_draft_accepted_tokens
      FROM ai_observations
      WHERE ${where}
    ),
    trace_latency AS (
      SELECT
        countIf(has_error) AS error_traces,
        avg(if(root_duration_ms > 0, root_duration_ms, span_wall_ms)) AS avg_trace_ms,
        quantile(0.5)(if(root_duration_ms > 0, root_duration_ms, span_wall_ms)) AS p50_trace_ms,
        quantile(0.95)(if(root_duration_ms > 0, root_duration_ms, span_wall_ms)) AS p95_trace_ms,
        quantile(0.99)(if(root_duration_ms > 0, root_duration_ms, span_wall_ms)) AS p99_trace_ms
      FROM trace_rollups
    )
    SELECT s.*, t.*, g.*
    FROM span_stats s
    CROSS JOIN trace_latency t
    CROSS JOIN gpu_stats g
  `;
  return { query: sql, params };
}

export const getAiOverview = analyticsRoute("AI overview", async (req: FastifyRequest, reply: FastifyReply) => {
  const siteId = Number((req.params as { siteId: string }).siteId);
  const rawQuery = req.query as AiFilterQuery;
  const user_ids = await resolveUserFilterAliases(siteId, rawQuery.user_id);
  const query: AiFilterQuery = user_ids.length > 0 ? { ...rawQuery, user_ids } : rawQuery;
  const rows = await runAnalyticsQuery<Record<string, unknown>>(buildAiOverviewQuery(siteId, query));
  const row = rows[0] ?? {};

  const traces = num(row.traces);
  const generations = num(row.generations);
  const errorTraces = num(row.error_traces);
  const inputTokens = num(row.input_tokens);
  const cacheReadTokens = num(row.cache_read_tokens);
  const draftTokens = num(row.draft_tokens) || num(row.gpu_draft_tokens);
  const draftAcceptedTokens = num(row.draft_tokens) > 0 ? num(row.draft_accepted_tokens) : num(row.gpu_draft_accepted_tokens);
  const totalGenerationMs = num(row.total_generation_ms);
  const profiledGenerationMs = num(row.profiled_generation_ms);
  const totalPrefillMs = num(row.total_prefill_ms);
  const totalDecodeMs = num(row.total_decode_ms);
  const totalOverheadMs = num(row.total_overhead_ms);
  const totalGuardrailsMs = num(row.total_guardrails_ms);
  const totalQueueMs = num(row.total_queue_ms);
  const profiledGenerations = num(row.profiled_generations);

  // When agent runs lack inline GPU timings (e.g. stripped by LiteLLM), surface hardware KPIs
  // from profiled inference spans in the same window without double-counting run totals.
  const useFallbackGpu = profiledGenerations === 0 && num(row.gpu_profiled_generations) > 0;
  const effProfiledCount = useFallbackGpu ? num(row.gpu_profiled_generations) : profiledGenerations;
  const effProfiledMs = useFallbackGpu ? num(row.gpu_profiled_generation_ms) : profiledGenerationMs;
  const effGpuMs = useFallbackGpu ? num(row.gpu_prefill_ms) + num(row.gpu_decode_ms) : totalPrefillMs + totalDecodeMs;
  const effOverheadMs = useFallbackGpu ? num(row.gpu_overhead_ms) : totalOverheadMs;

  const gpuEfficiencyPct = effProfiledMs > 0 && effProfiledCount > 0 ? round1((effGpuMs / effProfiledMs) * 100) : null;
  const overheadPct = effProfiledMs > 0 && effProfiledCount > 0 ? round1((effOverheadMs / effProfiledMs) * 100) : null;
  const avgOverheadPerTurnMs = effProfiledCount > 0 ? round1(effOverheadMs / effProfiledCount) : null;
  const avgPrefillTokS = nullableNum(row.avg_prefill_tok_s) ?? nullableNum(row.gpu_avg_prefill_tok_s);
  const avgDecodeTokS = nullableNum(row.avg_decode_tok_s) ?? nullableNum(row.gpu_avg_decode_tok_s);

  return reply.send({
    data: {
      traces,
      unique_users: num(row.unique_users),
      total_spans: num(row.total_spans),
      generations,
      tool_calls: num(row.tool_calls),
      error_traces: errorTraces,
      error_spans: num(row.error_spans),
      error_generations: num(row.error_generations),
      error_tools: num(row.error_tools),
      error_rate: traces > 0 ? round2((errorTraces / traces) * 100) : 0,
      avg_turns_per_trace: traces > 0 ? round2(generations / traces) : 0,
      input_tokens: inputTokens,
      output_tokens: num(row.output_tokens),
      cache_read_tokens: cacheReadTokens,
      cache_write_tokens: num(row.cache_write_tokens),
      reasoning_tokens: num(row.reasoning_tokens),
      total_tokens: num(row.total_tokens),
      cache_hit_rate: inputTokens > 0 ? round1((cacheReadTokens / inputTokens) * 100) : 0,
      draft_tokens: draftTokens,
      draft_accepted_tokens: draftAcceptedTokens,
      draft_accept_rate: draftTokens > 0 ? round1((draftAcceptedTokens / draftTokens) * 100) : null,
      cost_usd: Math.round(num(row.cost_usd) * 10000) / 10000,
      avg_trace_ms: nullableNum(row.avg_trace_ms),
      p50_trace_ms: nullableNum(row.p50_trace_ms),
      p95_trace_ms: nullableNum(row.p95_trace_ms),
      p99_trace_ms: nullableNum(row.p99_trace_ms),
      avg_generation_ms: nullableNum(row.avg_generation_ms),
      p95_generation_ms: nullableNum(row.p95_generation_ms),
      avg_ttft_ms: nullableNum(row.avg_ttft_ms),
      p95_ttft_ms: nullableNum(row.p95_ttft_ms),
      total_generation_ms: round1(totalGenerationMs),
      total_prefill_ms: round1(totalPrefillMs),
      total_decode_ms: round1(totalDecodeMs),
      total_overhead_ms: round1(totalOverheadMs),
      total_guardrails_ms: round1(totalGuardrailsMs),
      total_queue_ms: round1(totalQueueMs),
      total_tool_ms: round1(num(row.total_tool_ms)),
      total_launch_ms: round1(num(row.total_launch_ms)),
      profiled_generations: effProfiledCount,
      gpu_efficiency_pct: gpuEfficiencyPct,
      overhead_pct: overheadPct,
      avg_overhead_per_turn_ms: avgOverheadPerTurnMs,
      avg_prefill_tok_s: avgPrefillTokS,
      avg_decode_tok_s: avgDecodeTokS,
    },
  });
});

export function buildAiTimeSeriesQuery(siteId: number, query: AiFilterQuery): QuerySpec {
  const { where, params, timeWindow } = buildAiFilters(siteId, query);
  const { scopedWhere } = applyScopeWhere(where, query);
  const bucket = resolveBucket(query.bucket);
  const bucketExpr = timeWindow.bucketed("start_time", bucket);
  const fillClause = timeWindow.fill(bucket);

  const sql = `
    SELECT
      ${bucketExpr} AS time,
      uniqExact(trace_id) AS traces,
      countIf(observation_type = 'generation') AS generations,
      countIf(observation_type = 'tool') AS tool_calls,
      countIf(status_code = 'error') AS errors,
      sumIf(input_tokens, observation_type = 'generation') AS input_tokens,
      sumIf(cache_read_tokens, observation_type = 'generation') AS cache_read_tokens,
      sumIf(output_tokens, observation_type = 'generation') AS output_tokens,
      avgIf(duration_ms, observation_type = 'generation') AS avg_generation_ms,
      quantileIf(0.95)(duration_ms, observation_type = 'generation') AS p95_generation_ms,
      avgIf(ttft_ms, observation_type = 'generation' AND ttft_ms IS NOT NULL) AS avg_ttft_ms,
      sumIf(duration_ms, observation_type = 'generation') AS generation_ms,
      sumIf(coalesce(prefill_ms, 0), observation_type = 'generation') AS prefill_ms,
      sumIf(coalesce(decode_ms, 0), observation_type = 'generation') AS decode_ms,
      sumIf(coalesce(overhead_ms, 0), observation_type = 'generation') AS overhead_ms,
      sumIf(coalesce(guardrails_ms, 0), observation_type = 'generation') AS guardrails_ms,
      sumIf(duration_ms, observation_type = 'tool') AS tool_ms,
      sumIf(duration_ms, observation_type = 'span' AND name = 'workspace start') AS launch_ms
    FROM ai_observations
    WHERE ${scopedWhere}
    GROUP BY time
    ORDER BY time ASC
    ${fillClause}
  `;

  return { query: sql, params };
}

export const getAiTimeSeries = analyticsRoute("AI time series", async (req: FastifyRequest, reply: FastifyReply) => {
  const siteId = Number((req.params as { siteId: string }).siteId);
  const rawQuery = req.query as AiFilterQuery;
  const user_ids = await resolveUserFilterAliases(siteId, rawQuery.user_id);
  const query: AiFilterQuery = user_ids.length > 0 ? { ...rawQuery, user_ids } : rawQuery;
  const rows = await runAnalyticsQuery<Record<string, unknown>>(buildAiTimeSeriesQuery(siteId, query));

  const data = rows.map(row => ({
    time: String(row.time ?? ""),
    traces: num(row.traces),
    generations: num(row.generations),
    tool_calls: num(row.tool_calls),
    errors: num(row.errors),
    input_tokens: num(row.input_tokens),
    cache_read_tokens: num(row.cache_read_tokens),
    output_tokens: num(row.output_tokens),
    avg_generation_ms: nullableNum(row.avg_generation_ms),
    p95_generation_ms: nullableNum(row.p95_generation_ms),
    avg_ttft_ms: nullableNum(row.avg_ttft_ms),
    generation_ms: round1(num(row.generation_ms)),
    prefill_ms: round1(num(row.prefill_ms)),
    decode_ms: round1(num(row.decode_ms)),
    overhead_ms: round1(num(row.overhead_ms)),
    guardrails_ms: round1(num(row.guardrails_ms)),
    tool_ms: round1(num(row.tool_ms)),
    launch_ms: round1(num(row.launch_ms)),
  }));

  return reply.send({ data });
});

export function buildAiModelsQuery(siteId: number, query: AiFilterQuery): QuerySpec {
  const { where, params } = buildAiFilters(siteId, query);
  const sql = `
    SELECT
      provider,
      model,
      count() AS calls,
      uniqExact(trace_id) AS traces,
      countIf(status_code = 'error') AS errors,
      avg(duration_ms) AS avg_duration_ms,
      quantile(0.95)(duration_ms) AS p95_duration_ms,
      avgIf(ttft_ms, ttft_ms IS NOT NULL) AS avg_ttft_ms,
      avgIf(prefill_ms, prefill_ms IS NOT NULL) AS avg_prefill_ms,
      avgIf(decode_ms, decode_ms IS NOT NULL) AS avg_decode_ms,
      avgIf(overhead_ms, overhead_ms IS NOT NULL) AS avg_overhead_ms,
      avgIf(guardrails_ms, guardrails_ms IS NOT NULL) AS avg_guardrails_ms,
      sum(duration_ms) AS total_duration_ms,
      sumIf(duration_ms, prefill_ms IS NOT NULL OR decode_ms IS NOT NULL) AS profiled_duration_ms,
      sum(coalesce(prefill_ms, 0)) AS total_prefill_ms,
      sum(coalesce(decode_ms, 0)) AS total_decode_ms,
      sum(coalesce(overhead_ms, 0)) AS total_overhead_ms,
      countIf(prefill_ms IS NOT NULL OR decode_ms IS NOT NULL) AS profiled_calls,
      avgIf(prefill_tok_s, prefill_tok_s IS NOT NULL) AS avg_prefill_tok_s,
      avgIf(decode_tok_s, decode_tok_s IS NOT NULL) AS avg_decode_tok_s,
      sum(input_tokens) AS input_tokens,
      sum(cache_read_tokens) AS cache_read_tokens,
      sum(output_tokens) AS output_tokens,
      sum(reasoning_tokens) AS reasoning_tokens,
      sum(draft_tokens) AS draft_tokens,
      sum(draft_accepted_tokens) AS draft_accepted_tokens,
      sum(cost_usd) AS cost_usd
    FROM ai_observations
    WHERE ${where} AND observation_type = 'generation'
    GROUP BY provider, model
    ORDER BY calls DESC
    LIMIT 100
  `;
  return { query: sql, params };
}

export const getAiModels = analyticsRoute("AI models", async (req: FastifyRequest, reply: FastifyReply) => {
  const siteId = Number((req.params as { siteId: string }).siteId);
  const rawQuery = req.query as AiFilterQuery;
  const user_ids = await resolveUserFilterAliases(siteId, rawQuery.user_id);
  const query: AiFilterQuery = user_ids.length > 0 ? { ...rawQuery, user_ids } : rawQuery;
  const rows = await runAnalyticsQuery<Record<string, unknown>>(buildAiModelsQuery(siteId, query));

  const data = rows.map(row => {
    const calls = num(row.calls);
    const errors = num(row.errors);
    const inputTokens = num(row.input_tokens);
    const cacheReadTokens = num(row.cache_read_tokens);
    const draftTokens = num(row.draft_tokens);
    const draftAccepted = num(row.draft_accepted_tokens);
    const totalDuration = num(row.total_duration_ms);
    const profiledDuration = num(row.profiled_duration_ms);
    const profiled = num(row.profiled_calls);
    const gpuMs = num(row.total_prefill_ms) + num(row.total_decode_ms);
    const effDenom = profiledDuration > 0 ? profiledDuration : totalDuration;

    return {
      provider: String(row.provider || "unknown"),
      model: String(row.model || "unknown"),
      calls,
      traces: num(row.traces),
      errors,
      error_rate: calls > 0 ? round2((errors / calls) * 100) : 0,
      avg_duration_ms: nullableNum(row.avg_duration_ms),
      p95_duration_ms: nullableNum(row.p95_duration_ms),
      avg_ttft_ms: nullableNum(row.avg_ttft_ms),
      avg_prefill_ms: nullableNum(row.avg_prefill_ms),
      avg_decode_ms: nullableNum(row.avg_decode_ms),
      avg_overhead_ms: nullableNum(row.avg_overhead_ms),
      avg_guardrails_ms: nullableNum(row.avg_guardrails_ms),
      gpu_efficiency_pct: profiled > 0 && effDenom > 0 ? round1((gpuMs / effDenom) * 100) : null,
      avg_prefill_tok_s: nullableNum(row.avg_prefill_tok_s),
      avg_decode_tok_s: nullableNum(row.avg_decode_tok_s),
      input_tokens: inputTokens,
      cache_read_tokens: cacheReadTokens,
      cache_hit_rate: inputTokens > 0 ? round1((cacheReadTokens / inputTokens) * 100) : 0,
      output_tokens: num(row.output_tokens),
      reasoning_tokens: num(row.reasoning_tokens),
      draft_accept_rate: draftTokens > 0 ? round1((draftAccepted / draftTokens) * 100) : null,
      cost_usd: Math.round(num(row.cost_usd) * 10000) / 10000,
    };
  });

  return reply.send({ data });
});

export function buildAiToolsQuery(siteId: number, query: AiFilterQuery): QuerySpec {
  const { where, params } = buildAiFilters(siteId, query);
  const { scopedWhere } = applyScopeWhere(where, query);
  const sql = `
    SELECT
      name,
      count() AS calls,
      uniqExact(trace_id) AS traces,
      countIf(status_code = 'error') AS errors,
      sum(duration_ms) AS total_duration_ms,
      avg(duration_ms) AS avg_duration_ms,
      quantile(0.95)(duration_ms) AS p95_duration_ms,
      max(duration_ms) AS max_duration_ms
    FROM ai_observations
    WHERE ${scopedWhere} AND observation_type = 'tool'
    GROUP BY name
    ORDER BY total_duration_ms DESC
    LIMIT 100
  `;
  return { query: sql, params };
}

export const getAiTools = analyticsRoute("AI tools", async (req: FastifyRequest, reply: FastifyReply) => {
  const siteId = Number((req.params as { siteId: string }).siteId);
  const rawQuery = req.query as AiFilterQuery;
  const user_ids = await resolveUserFilterAliases(siteId, rawQuery.user_id);
  const query: AiFilterQuery = user_ids.length > 0 ? { ...rawQuery, user_ids } : rawQuery;
  const rows = await runAnalyticsQuery<Record<string, unknown>>(buildAiToolsQuery(siteId, query));

  const data = rows.map(row => {
    const calls = num(row.calls);
    const errors = num(row.errors);
    return {
      name: String(row.name || "unknown"),
      calls,
      traces: num(row.traces),
      errors,
      error_rate: calls > 0 ? round2((errors / calls) * 100) : 0,
      total_duration_ms: round1(num(row.total_duration_ms)),
      avg_duration_ms: nullableNum(row.avg_duration_ms),
      p95_duration_ms: nullableNum(row.p95_duration_ms),
      max_duration_ms: nullableNum(row.max_duration_ms),
    };
  });

  return reply.send({ data });
});

export function buildAiUsersQuery(siteId: number, query: AiFilterQuery): QuerySpec {
  const { where, params } = buildAiFilters(siteId, query);
  const { scopedWhere } = applyScopeWhere(where, query);
  const sql = `
    SELECT
      user_id,
      uniqExact(trace_id) AS traces,
      countIf(observation_type = 'generation') AS generations,
      countIf(observation_type = 'tool') AS tool_calls,
      countIf(status_code = 'error') AS errors,
      sumIf(input_tokens, observation_type = 'generation') AS input_tokens,
      sumIf(cache_read_tokens, observation_type = 'generation') AS cache_read_tokens,
      sumIf(output_tokens, observation_type = 'generation') AS output_tokens,
      sumIf(total_tokens, observation_type = 'generation') AS total_tokens,
      sumIf(duration_ms, observation_type = 'generation') AS total_generation_ms,
      sum(cost_usd) AS cost_usd
    FROM ai_observations
    WHERE ${scopedWhere} AND user_id != ''
    GROUP BY user_id
    ORDER BY traces DESC
    LIMIT 100
  `;
  return { query: sql, params };
}

export const getAiUsers = analyticsRoute("AI users", async (req: FastifyRequest, reply: FastifyReply) => {
  const siteId = Number((req.params as { siteId: string }).siteId);
  const rawQuery = req.query as AiFilterQuery;
  const user_ids = await resolveUserFilterAliases(siteId, rawQuery.user_id);
  const query: AiFilterQuery = user_ids.length > 0 ? { ...rawQuery, user_ids } : rawQuery;
  const rows = await runAnalyticsQuery<Record<string, unknown>>(buildAiUsersQuery(siteId, query));
  const linkedProfiles = await resolveAiUsersToProfiles(
    siteId,
    rows.map(r => String(r.user_id || ""))
  );

  const data = rows.map(row => {
    const userId = String(row.user_id);
    const linked = linkedProfiles.get(userId);
    const inputTokens = num(row.input_tokens);
    const cacheReadTokens = num(row.cache_read_tokens);
    return {
      user_id: userId,
      rybbit_user_id: linked?.rybbit_user_id ?? null,
      user_display_name: linked?.user_display_name ?? null,
      traces: num(row.traces),
      generations: num(row.generations),
      tool_calls: num(row.tool_calls),
      errors: num(row.errors),
      input_tokens: inputTokens,
      cache_read_tokens: cacheReadTokens,
      output_tokens: num(row.output_tokens),
      total_tokens: num(row.total_tokens),
      cache_hit_rate: inputTokens > 0 ? round1((cacheReadTokens / inputTokens) * 100) : 0,
      total_generation_ms: round1(num(row.total_generation_ms)),
      cost_usd: Math.round(num(row.cost_usd) * 10000) / 10000,
    };
  });

  return reply.send({ data });
});

const TRACE_SORT_COLUMNS: Record<string, string> = {
  start_time: "trace_start_time",
  duration_ms: "trace_duration_ms",
  overhead_ms: "sum_overhead_ms",
  total_tokens: "sum_total_tokens",
  generations: "generations",
};

export function buildAiTracesQueries(
  siteId: number,
  query: AiFilterQuery
): { dataSpec: QuerySpec; countSpec: QuerySpec } {
  const { where, params } = buildAiFilters(siteId, query);
  const { scopedWhere } = applyScopeWhere(where, query);
  const sortCol = TRACE_SORT_COLUMNS[query.sort_by ?? ""] ?? "trace_start_time";
  const sortDir = query.sort_dir === "asc" ? "ASC" : "DESC";
  const { limitStatement, offsetStatement } = getPaginationStatements(query, 25, false);

  // Output aliases stay distinct from source column names so ClickHouse never
  // substitutes a SELECT aggregate alias into the WHERE clause.
  const dataSql = `
    SELECT
      trace_id,
      coalesce(
        nullIf(anyIf(trace_name, parent_span_id = '' AND trace_name != ''), ''),
        nullIf(anyIf(name, parent_span_id = ''), ''),
        any(name)
      ) AS trace_label,
      if(
        countIf(status_code = 'error' AND observation_type != 'tool') > 0,
        'error',
        if(countIf(status_code = 'warning' OR (status_code = 'error' AND observation_type = 'tool')) > 0, 'warning', 'ok')
      ) AS trace_status_code,
      coalesce(
        nullIf(anyIf(status_message, status_code = 'error' AND status_message != ''), ''),
        anyIf(status_message, status_message != '')
      ) AS trace_status_message,
      coalesce(nullIf(anyIf(user_id, user_id != ''), ''), '') AS trace_user_id,
      coalesce(nullIf(anyIf(session_id, session_id != ''), ''), '') AS trace_session_id,
      coalesce(nullIf(anyIf(model, observation_type = 'generation' AND model != ''), ''), anyIf(model, model != '')) AS trace_model,
      coalesce(nullIf(anyIf(provider, observation_type = 'generation' AND provider != ''), ''), anyIf(provider, provider != '')) AS trace_provider,
      arrayDistinct(arrayFlatten(groupArray(tags))) AS trace_tags,
      min(start_time) AS trace_start_time,
      max(end_time) AS trace_end_time,
      greatest(
        maxIf(duration_ms, parent_span_id = ''),
        toFloat64(dateDiff('millisecond', min(start_time), max(end_time)))
      ) AS trace_duration_ms,
      count() AS span_count,
      countIf(observation_type = 'generation') AS generations,
      countIf(observation_type = 'tool') AS tool_calls,
      countIf(status_code = 'error') AS error_spans,
      sumIf(input_tokens, observation_type = 'generation') AS sum_input_tokens,
      sumIf(cache_read_tokens, observation_type = 'generation') AS sum_cache_read_tokens,
      sumIf(output_tokens, observation_type = 'generation') AS sum_output_tokens,
      sumIf(reasoning_tokens, observation_type = 'generation') AS sum_reasoning_tokens,
      sumIf(total_tokens, observation_type = 'generation') AS sum_total_tokens,
      sum(cost_usd) AS sum_cost_usd,
      sumIf(duration_ms, observation_type = 'generation') AS generation_ms,
      sumIf(duration_ms, observation_type = 'generation' AND (prefill_ms IS NOT NULL OR decode_ms IS NOT NULL)) AS profiled_generation_ms,
      sumIf(coalesce(prefill_ms, 0), observation_type = 'generation') AS sum_prefill_ms,
      sumIf(coalesce(decode_ms, 0), observation_type = 'generation') AS sum_decode_ms,
      sumIf(coalesce(overhead_ms, 0), observation_type = 'generation') AS sum_overhead_ms,
      sumIf(coalesce(guardrails_ms, 0), observation_type = 'generation') AS sum_guardrails_ms,
      sumIf(duration_ms, observation_type = 'tool') AS tool_ms,
      sumIf(duration_ms, observation_type = 'span' AND name = 'workspace start') AS launch_ms,
      countIf(observation_type = 'generation' AND (prefill_ms IS NOT NULL OR decode_ms IS NOT NULL)) AS profiled_generations,
      avgIf(ttft_ms, observation_type = 'generation' AND ttft_ms IS NOT NULL) AS avg_ttft_ms,
      avgIf(prefill_tok_s, observation_type = 'generation' AND prefill_tok_s IS NOT NULL) AS avg_prefill_tok_s,
      avgIf(decode_tok_s, observation_type = 'generation' AND decode_tok_s IS NOT NULL) AS avg_decode_tok_s,
      substring(anyIf(input, parent_span_id = '' AND input != ''), 1, 240) AS input_preview
    FROM ai_observations
    WHERE ${scopedWhere}
    GROUP BY trace_id
    ORDER BY ${sortCol} ${sortDir}
    ${limitStatement}
    ${offsetStatement}
  `;

  const countSql = `
    SELECT uniqExact(trace_id) AS totalCount
    FROM ai_observations
    WHERE ${scopedWhere}
  `;

  return {
    dataSpec: { query: dataSql, params },
    countSpec: { query: countSql, params },
  };
}

export const getAiTraces = analyticsRoute("AI traces", async (req: FastifyRequest, reply: FastifyReply) => {
  const siteId = Number((req.params as { siteId: string }).siteId);
  const rawQuery = req.query as AiFilterQuery;
  const user_ids = await resolveUserFilterAliases(siteId, rawQuery.user_id);
  const query: AiFilterQuery = user_ids.length > 0 ? { ...rawQuery, user_ids } : rawQuery;
  const { dataSpec, countSpec } = buildAiTracesQueries(siteId, query);
  const { data: rows, totalCount } = await runPaginatedQuery<Record<string, unknown>>(dataSpec, countSpec);
  const linkedProfiles = await resolveAiUsersToProfiles(
    siteId,
    rows.map(r => String(r.trace_user_id || ""))
  );

  const data = rows.map(row => {
    const userId = String(row.trace_user_id || "");
    const linked = linkedProfiles.get(userId);
    const inputTokens = num(row.sum_input_tokens);
    const cacheReadTokens = num(row.sum_cache_read_tokens);
    const generationMs = num(row.generation_ms);
    const profiledGenerationMs = num(row.profiled_generation_ms);
    const prefillMs = num(row.sum_prefill_ms);
    const decodeMs = num(row.sum_decode_ms);
    const profiled = num(row.profiled_generations);
    const effDenom = profiledGenerationMs > 0 ? profiledGenerationMs : generationMs;

    return {
      trace_id: String(row.trace_id),
      trace_name: String(row.trace_label || "trace"),
      status_code: String(row.trace_status_code || "ok"),
      status_message: String(row.trace_status_message || ""),
      user_id: userId,
      rybbit_user_id: linked?.rybbit_user_id ?? null,
      user_display_name: linked?.user_display_name ?? null,
      session_id: String(row.trace_session_id || ""),
      model: String(row.trace_model || ""),
      provider: String(row.trace_provider || ""),
      tags: Array.isArray(row.trace_tags) ? row.trace_tags.map(String) : [],
      start_time: String(row.trace_start_time ?? ""),
      end_time: String(row.trace_end_time ?? ""),
      duration_ms: round1(num(row.trace_duration_ms)),
      span_count: num(row.span_count),
      generations: num(row.generations),
      tool_calls: num(row.tool_calls),
      error_spans: num(row.error_spans),
      input_tokens: inputTokens,
      cache_read_tokens: cacheReadTokens,
      output_tokens: num(row.sum_output_tokens),
      reasoning_tokens: num(row.sum_reasoning_tokens),
      total_tokens: num(row.sum_total_tokens),
      cache_hit_rate: inputTokens > 0 ? round1((cacheReadTokens / inputTokens) * 100) : 0,
      cost_usd: Math.round(num(row.sum_cost_usd) * 10000) / 10000,
      generation_ms: round1(generationMs),
      prefill_ms: round1(prefillMs),
      decode_ms: round1(decodeMs),
      overhead_ms: round1(num(row.sum_overhead_ms)),
      guardrails_ms: round1(num(row.sum_guardrails_ms)),
      tool_ms: round1(num(row.tool_ms)),
      launch_ms: round1(num(row.launch_ms)),
      gpu_efficiency_pct:
        profiled > 0 && effDenom > 0 ? round1(((prefillMs + decodeMs) / effDenom) * 100) : null,
      avg_ttft_ms: nullableNum(row.avg_ttft_ms),
      avg_prefill_tok_s: nullableNum(row.avg_prefill_tok_s),
      avg_decode_tok_s: nullableNum(row.avg_decode_tok_s),
      input_preview: String(row.input_preview || ""),
    };
  });

  return reply.send({ data, totalCount });
});

export interface AiTraceSpan {
  trace_id: string;
  span_id: string;
  parent_span_id: string;
  name: string;
  observation_type: string;
  service_name: string;
  environment: string;
  release: string;
  session_id: string;
  user_id: string;
  trace_name: string;
  tags: string[];
  start_time: string;
  end_time: string;
  duration_ms: number;
  ttft_ms: number | null;
  prefill_ms: number | null;
  decode_ms: number | null;
  guardrails_ms: number | null;
  overhead_ms: number | null;
  queue_ms: number | null;
  prefill_tok_s: number | null;
  decode_tok_s: number | null;
  provider: string;
  model: string;
  account: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  draft_tokens: number;
  draft_accepted_tokens: number;
  cost_usd: number;
  status_code: string;
  status_message: string;
  http_status: number | null;
  attempts: number;
  finish_reason: string;
  input: string;
  output: string;
  metadata: Record<string, unknown>;
}

export interface BottleneckInsight {
  kind: "overhead" | "guardrails" | "tools" | "cache_miss" | "launch" | "errors";
  severity: "warning" | "error" | "info";
  value_ms?: number;
  share_pct?: number;
  per_turn_ms?: number;
  count?: number;
  detail: string;
}

function parseIsoMs(ts: string): number {
  const normalized = ts.includes("T") ? ts : ts.replace(" ", "T");
  const withZ = /(?:Z|[+-]\d{2}:?\d{2})$/.test(normalized) ? normalized : `${normalized}Z`;
  const parsed = Date.parse(withZ);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function summarizeTraceSpans(spans: AiTraceSpan[]) {
  if (spans.length === 0) return null;

  const root = spans.find(s => !s.parent_span_id) ?? spans[0]!;
  let minStart = Number.POSITIVE_INFINITY;
  let maxEnd = 0;

  let generationWallMs = 0;
  let profiledGenerationWallMs = 0;
  let prefillMs = 0;
  let decodeMs = 0;
  let overheadMs = 0;
  let guardrailsMs = 0;
  let queueMs = 0;
  let toolMs = 0;
  let launchMs = 0;

  let turns = 0;
  let profiledTurns = 0;
  let toolCalls = 0;
  let errorCount = 0;
  let hardErrorCount = 0;

  let inputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  let draftTokens = 0;
  let draftAccepted = 0;
  let costUsd = 0;

  const ttfts: number[] = [];
  const prefillRates: number[] = [];
  const decodeRates: number[] = [];
  const models = new Set<string>();
  const providers = new Set<string>();
  const tags = new Set<string>();

  for (const s of spans) {
    const sMs = parseIsoMs(s.start_time);
    const eMs = parseIsoMs(s.end_time);
    if (sMs > 0 && sMs < minStart) minStart = sMs;
    if (eMs > maxEnd) maxEnd = eMs;

    for (const tag of s.tags) tags.add(tag);
    if (s.status_code === "error") {
      errorCount++;
      if (s.observation_type !== "tool") hardErrorCount++;
    }
    costUsd += s.cost_usd;

    if (s.observation_type === "generation") {
      turns++;
      generationWallMs += s.duration_ms;
      if (s.model) models.add(s.model);
      if (s.provider) providers.add(s.provider);
      if (s.prefill_ms !== null || s.decode_ms !== null) {
        profiledTurns++;
        profiledGenerationWallMs += s.duration_ms;
        prefillMs += s.prefill_ms ?? 0;
        decodeMs += s.decode_ms ?? 0;
        overheadMs += s.overhead_ms ?? 0;
      }
      if (s.guardrails_ms !== null) guardrailsMs += s.guardrails_ms;
      if (s.queue_ms !== null) queueMs += s.queue_ms;
      if (s.ttft_ms !== null) ttfts.push(s.ttft_ms);
      if (s.prefill_tok_s !== null) prefillRates.push(s.prefill_tok_s);
      if (s.decode_tok_s !== null) decodeRates.push(s.decode_tok_s);

      inputTokens += s.input_tokens;
      cacheReadTokens += s.cache_read_tokens;
      cacheWriteTokens += s.cache_write_tokens;
      outputTokens += s.output_tokens;
      reasoningTokens += s.reasoning_tokens;
      totalTokens += s.total_tokens;
      draftTokens += s.draft_tokens;
      draftAccepted += s.draft_accepted_tokens;
    } else if (s.observation_type === "tool") {
      toolCalls++;
      toolMs += s.duration_ms;
    } else if (s.name === "workspace start") {
      launchMs += s.duration_ms;
    }
  }

  const spanWindowMs = Number.isFinite(minStart) && maxEnd >= minStart ? maxEnd - minStart : 0;
  const totalWallMs = Math.max(root.duration_ms, spanWindowMs);
  const gpuMs = prefillMs + decodeMs;
  const accountedWallMs = generationWallMs + toolMs + launchMs;
  const agentGapMs = Math.max(0, totalWallMs - accountedWallMs);

  const avg = (arr: number[]) => (arr.length > 0 ? round1(arr.reduce((a, b) => a + b, 0) / arr.length) : null);
  const cacheHitRate = inputTokens > 0 ? round1((cacheReadTokens / inputTokens) * 100) : 0;
  const draftAcceptRate = draftTokens > 0 ? round1((draftAccepted / draftTokens) * 100) : null;
  const effDenom = profiledGenerationWallMs > 0 ? profiledGenerationWallMs : generationWallMs;
  const gpuEfficiencyPct = profiledTurns > 0 && effDenom > 0 ? round1((gpuMs / effDenom) * 100) : null;
  const overheadPct = profiledTurns > 0 && effDenom > 0 ? round1((overheadMs / effDenom) * 100) : null;

  const insights: BottleneckInsight[] = [];
  if (profiledTurns > 0 && effDenom > 0 && overheadMs / effDenom >= 0.12 && overheadMs >= 500) {
    const pct = round1((overheadMs / effDenom) * 100);
    const perTurn = round1(overheadMs / profiledTurns);
    insights.push({
      kind: "overhead",
      severity: pct >= 20 ? "error" : "warning",
      value_ms: round1(overheadMs),
      share_pct: pct,
      per_turn_ms: perTurn,
      detail: `${round1(overheadMs / 1000)}s (${pct}% of model time, ~${perTurn}ms/turn) spent outside GPU prefill/decode (tokenization, wrapper, or network)`,
    });
  }
  if (guardrailsMs >= 500 && totalWallMs > 0 && guardrailsMs / totalWallMs >= 0.05) {
    const pct = round1((guardrailsMs / totalWallMs) * 100);
    insights.push({
      kind: "guardrails",
      severity: pct >= 15 ? "warning" : "info",
      value_ms: round1(guardrailsMs),
      share_pct: pct,
      detail: `${round1(guardrailsMs / 1000)}s (${pct}%) spent in Guardrails scanning/masking`,
    });
  }
  if (toolMs >= 1000 && totalWallMs > 0 && toolMs / totalWallMs >= 0.25) {
    const pct = round1((toolMs / totalWallMs) * 100);
    insights.push({
      kind: "tools",
      severity: "info",
      value_ms: round1(toolMs),
      share_pct: pct,
      count: toolCalls,
      detail: `${round1(toolMs / 1000)}s (${pct}%) across ${toolCalls} tool calls`,
    });
  }
  if (turns >= 3 && inputTokens >= 20_000 && cacheHitRate < 50) {
    insights.push({
      kind: "cache_miss",
      severity: "warning",
      share_pct: cacheHitRate,
      detail: `Low prompt cache hit rate (${cacheHitRate}%) across ${turns} turns`,
    });
  }
  if (errorCount > 0) {
    insights.push({
      kind: "errors",
      severity: "error",
      count: errorCount,
      detail: `${errorCount} span(s) ended with an error`,
    });
  }

  return {
    trace_id: root.trace_id,
    trace_name: root.trace_name || root.name,
    status_code: hardErrorCount > 0 ? "error" : errorCount > 0 || spans.some(s => s.status_code === "warning") ? "warning" : "ok",
    status_message: spans.find(s => s.status_code === "error" && s.status_message)?.status_message ?? root.status_message,
    user_id: spans.find(s => s.user_id)?.user_id ?? "",
    session_id: spans.find(s => s.session_id)?.session_id ?? "",
    models: [...models],
    providers: [...providers],
    tags: [...tags],
    start_time: new Date(minStart).toISOString(),
    end_time: new Date(maxEnd).toISOString(),
    start_ms: minStart,
    end_ms: maxEnd,
    total_wall_ms: round1(totalWallMs),
    turns,
    profiled_turns: profiledTurns,
    tool_calls: toolCalls,
    error_count: errorCount,
    breakdown: {
      generation_wall_ms: round1(generationWallMs),
      gpu_ms: round1(gpuMs),
      prefill_ms: round1(prefillMs),
      decode_ms: round1(decodeMs),
      overhead_ms: round1(overheadMs),
      guardrails_ms: round1(guardrailsMs),
      queue_ms: round1(queueMs),
      tool_ms: round1(toolMs),
      launch_ms: round1(launchMs),
      agent_gap_ms: round1(agentGapMs),
      gpu_efficiency_pct: gpuEfficiencyPct,
      overhead_pct: overheadPct,
      avg_overhead_per_turn_ms: profiledTurns > 0 ? round1(overheadMs / profiledTurns) : null,
      avg_ttft_ms: avg(ttfts),
      avg_prefill_tok_s: avg(prefillRates),
      avg_decode_tok_s: avg(decodeRates),
    },
    tokens: {
      input_tokens: inputTokens,
      cache_read_tokens: cacheReadTokens,
      cache_write_tokens: cacheWriteTokens,
      output_tokens: outputTokens,
      reasoning_tokens: reasoningTokens,
      total_tokens: totalTokens,
      cache_hit_rate: cacheHitRate,
      draft_tokens: draftTokens,
      draft_accepted_tokens: draftAccepted,
      draft_accept_rate: draftAcceptRate,
      cost_usd: Math.round(costUsd * 10000) / 10000,
    },
    insights,
  };
}

export function buildAiTraceDetailQuery(siteId: number, traceId: string): QuerySpec {
  return {
    query: `
      SELECT *
      FROM ai_observations
      WHERE site_id = {siteId:UInt16} AND trace_id = {traceId:String}
      ORDER BY start_time ASC, span_id ASC
      LIMIT 2000
    `,
    params: { siteId, traceId },
  };
}

export const getAiTraceDetail = analyticsRoute("AI trace detail", async (req: FastifyRequest, reply: FastifyReply) => {
  const { siteId: rawSiteId, traceId } = req.params as { siteId: string; traceId: string };
  const siteId = Number(rawSiteId);
  const rows = await runAnalyticsQuery<Record<string, unknown>>(buildAiTraceDetailQuery(siteId, traceId));

  if (rows.length === 0) {
    return reply.status(404).send({ error: "Trace not found" });
  }

  const spans: AiTraceSpan[] = rows.map(row => {
    let parsedMeta: Record<string, unknown> = {};
    if (typeof row.metadata === "string" && row.metadata.startsWith("{")) {
      try {
        parsedMeta = JSON.parse(row.metadata);
      } catch {
        parsedMeta = {};
      }
    }
    return {
      trace_id: String(row.trace_id),
      span_id: String(row.span_id),
      parent_span_id: String(row.parent_span_id || ""),
      name: String(row.name || ""),
      observation_type: String(row.observation_type || "span"),
      service_name: String(row.service_name || ""),
      environment: String(row.environment || ""),
      release: String(row.release || ""),
      session_id: String(row.session_id || ""),
      user_id: String(row.user_id || ""),
      trace_name: String(row.trace_name || ""),
      tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
      start_time: String(row.start_time ?? ""),
      end_time: String(row.end_time ?? ""),
      duration_ms: round1(num(row.duration_ms)),
      ttft_ms: nullableNum(row.ttft_ms),
      prefill_ms: nullableNum(row.prefill_ms),
      decode_ms: nullableNum(row.decode_ms),
      guardrails_ms: nullableNum(row.guardrails_ms),
      overhead_ms: nullableNum(row.overhead_ms),
      queue_ms: nullableNum(row.queue_ms),
      prefill_tok_s: nullableNum(row.prefill_tok_s),
      decode_tok_s: nullableNum(row.decode_tok_s),
      provider: String(row.provider || ""),
      model: String(row.model || ""),
      account: String(row.account || ""),
      input_tokens: num(row.input_tokens),
      output_tokens: num(row.output_tokens),
      cache_read_tokens: num(row.cache_read_tokens),
      cache_write_tokens: num(row.cache_write_tokens),
      reasoning_tokens: num(row.reasoning_tokens),
      total_tokens: num(row.total_tokens),
      draft_tokens: num(row.draft_tokens),
      draft_accepted_tokens: num(row.draft_accepted_tokens),
      cost_usd: Math.round(num(row.cost_usd) * 10000) / 10000,
      status_code: String(row.status_code || "ok"),
      status_message: String(row.status_message || ""),
      http_status: nullableNum(row.http_status),
      attempts: Math.max(1, num(row.attempts) || 1),
      finish_reason: String(row.finish_reason || ""),
      input: String(row.input || ""),
      output: String(row.output || ""),
      metadata: parsedMeta,
    };
  });

  const summary = summarizeTraceSpans(spans);
  if (summary && summary.user_id) {
    const linked = (await resolveAiUsersToProfiles(siteId, [summary.user_id])).get(summary.user_id);
    return reply.send({
      data: {
        summary: {
          ...summary,
          rybbit_user_id: linked?.rybbit_user_id ?? null,
          user_display_name: linked?.user_display_name ?? null,
        },
        spans,
      },
    });
  }
  return reply.send({
    data: {
      summary: summary ? { ...summary, rybbit_user_id: null, user_display_name: null } : null,
      spans,
    },
  });
});
