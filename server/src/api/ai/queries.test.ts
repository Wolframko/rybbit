import { describe, expect, it } from "vitest";
import {
  buildAiModelsQuery,
  buildAiOverviewQuery,
  buildAiTimeSeriesQuery,
  buildAiTracesQueries,
  summarizeTraceSpans,
  type AiTraceSpan,
} from "./queries.js";

function makeSpan(overrides: Partial<AiTraceSpan>): AiTraceSpan {
  return {
    trace_id: "6f74b0e9",
    span_id: "s1",
    parent_span_id: "root",
    name: "local/strata",
    observation_type: "generation",
    service_name: "octopus-accounts",
    environment: "production",
    release: "v1.0.2",
    session_id: "conv-1",
    user_id: "rkhomutov",
    trace_name: "",
    tags: [],
    start_time: "2026-12-08 21:33:00.000",
    end_time: "2026-12-08 21:33:04.800",
    duration_ms: 4800,
    ttft_ms: 1650,
    prefill_ms: 600,
    decode_ms: 3180,
    guardrails_ms: 20,
    overhead_ms: 1000,
    queue_ms: 0,
    prefill_tok_s: 3200,
    decode_tok_s: 110,
    provider: "local",
    model: "strata",
    account: "gpu-01",
    input_tokens: 200000,
    output_tokens: 350,
    cache_read_tokens: 198000,
    cache_write_tokens: 0,
    reasoning_tokens: 100,
    total_tokens: 200350,
    draft_tokens: 400,
    draft_accepted_tokens: 280,
    cost_usd: 0,
    status_code: "ok",
    status_message: "",
    http_status: 200,
    attempts: 1,
    finish_reason: "stop",
    input: "",
    output: "",
    metadata: {},
    ...overrides,
  };
}

describe("AI observability query builders", () => {
  it("parameterizes site_id and filters safely", () => {
    const spec = buildAiOverviewQuery(1, {
      model: "strata",
      provider: "local",
      user_id: "alice",
      status: "error",
      start_date: "2026-12-01",
      end_date: "2026-12-08",
      time_zone: "UTC",
    });

    expect(spec.params).toMatchObject({
      siteId: 1,
      model: "strata",
      provider: "local",
      userId: "alice",
      status: "error",
    });
    expect(spec.query).toContain("site_id = {siteId:UInt16}");
    expect(spec.query).toContain("model = {model:String}");
    expect(spec.query).toContain("start_time >=");
  });

  it("builds bucketed time series with WITH FILL", () => {
    const spec = buildAiTimeSeriesQuery(1, {
      bucket: "hour",
      start_date: "2026-12-07",
      end_date: "2026-12-08",
      time_zone: "UTC",
    });
    expect(spec.query).toContain("toStartOfHour");
    expect(spec.query).toContain("WITH FILL");
  });

  it("validates trace sort columns against allowlist", () => {
    const { dataSpec } = buildAiTracesQueries(1, {
      sort_by: "DROP TABLE events",
      sort_dir: "asc",
      limit: 10,
      page: 2,
    });
    expect(dataSpec.query).toContain("ORDER BY trace_start_time ASC");
    expect(dataSpec.query).toContain("LIMIT 10");
    expect(dataSpec.query).toContain("OFFSET 10");
  });

  it("filters models query to generation observations", () => {
    const spec = buildAiModelsQuery(1, {});
    expect(spec.query).toContain("observation_type = 'generation'");
  });
});

describe("summarizeTraceSpans", () => {
  it("reproduces the millisecond bottleneck breakdown and flags wrapper overhead", () => {
    const spans: AiTraceSpan[] = [
      makeSpan({
        span_id: "root",
        parent_span_id: "",
        name: "chat answer",
        trace_name: "chat answer",
        observation_type: "agent",
        start_time: "2026-12-08 21:32:58.000",
        end_time: "2026-12-08 21:33:12.000",
        duration_ms: 14000,
        prefill_ms: null,
        decode_ms: null,
        overhead_ms: null,
        guardrails_ms: null,
        ttft_ms: null,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        total_tokens: 0,
      }),
      makeSpan({
        span_id: "gen-1",
        start_time: "2026-12-08 21:32:59.000",
        end_time: "2026-12-08 21:33:03.800",
        duration_ms: 4800,
        prefill_ms: 600,
        decode_ms: 3180,
        guardrails_ms: 20,
        overhead_ms: 1000,
      }),
      makeSpan({
        span_id: "tool-1",
        name: "bash",
        observation_type: "tool",
        start_time: "2026-12-08 21:33:03.900",
        end_time: "2026-12-08 21:33:05.900",
        duration_ms: 2000,
        prefill_ms: null,
        decode_ms: null,
        overhead_ms: null,
        guardrails_ms: null,
        ttft_ms: null,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        total_tokens: 0,
      }),
      makeSpan({
        span_id: "gen-2",
        start_time: "2026-12-08 21:33:06.000",
        end_time: "2026-12-08 21:33:10.800",
        duration_ms: 4800,
        prefill_ms: 600,
        decode_ms: 3180,
        guardrails_ms: 20,
        overhead_ms: 1000,
      }),
    ];

    const summary = summarizeTraceSpans(spans)!;
    expect(summary.total_wall_ms).toBe(14000);
    expect(summary.turns).toBe(2);
    expect(summary.tool_calls).toBe(1);
    expect(summary.breakdown.generation_wall_ms).toBe(9600);
    expect(summary.breakdown.gpu_ms).toBe(7560);
    expect(summary.breakdown.prefill_ms).toBe(1200);
    expect(summary.breakdown.decode_ms).toBe(6360);
    expect(summary.breakdown.overhead_ms).toBe(2000);
    expect(summary.breakdown.avg_overhead_per_turn_ms).toBe(1000);
    expect(summary.breakdown.guardrails_ms).toBe(40);
    expect(summary.breakdown.tool_ms).toBe(2000);
    expect(summary.breakdown.gpu_efficiency_pct).toBe(78.8);
    expect(summary.breakdown.overhead_pct).toBe(20.8);
    expect(summary.tokens.cache_hit_rate).toBe(99);
    expect(summary.tokens.draft_accept_rate).toBe(70);
    expect(summary.insights.some(i => i.kind === "overhead" && i.severity === "error")).toBe(true);
  });
});
