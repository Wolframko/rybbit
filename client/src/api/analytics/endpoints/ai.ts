export interface AiOverview {
  traces: number;
  unique_users: number;
  total_spans: number;
  generations: number;
  tool_calls: number;
  error_traces: number;
  error_spans: number;
  error_generations: number;
  error_tools: number;
  error_rate: number;
  avg_turns_per_trace: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  cache_hit_rate: number;
  draft_tokens: number;
  draft_accepted_tokens: number;
  draft_accept_rate: number | null;
  cost_usd: number;
  avg_trace_ms: number | null;
  p50_trace_ms: number | null;
  p95_trace_ms: number | null;
  p99_trace_ms: number | null;
  avg_generation_ms: number | null;
  p95_generation_ms: number | null;
  avg_ttft_ms: number | null;
  p95_ttft_ms: number | null;
  total_generation_ms: number;
  total_prefill_ms: number;
  total_decode_ms: number;
  total_overhead_ms: number;
  total_guardrails_ms: number;
  total_queue_ms: number;
  total_tool_ms: number;
  total_launch_ms: number;
  profiled_generations: number;
  gpu_efficiency_pct: number | null;
  overhead_pct: number | null;
  avg_overhead_per_turn_ms: number | null;
  avg_prefill_tok_s: number | null;
  avg_decode_tok_s: number | null;
}

export interface AiTimeSeriesPoint {
  time: string;
  traces: number;
  generations: number;
  tool_calls: number;
  errors: number;
  input_tokens: number;
  cache_read_tokens: number;
  output_tokens: number;
  avg_generation_ms: number | null;
  p95_generation_ms: number | null;
  avg_ttft_ms: number | null;
  generation_ms: number;
  prefill_ms: number;
  decode_ms: number;
  overhead_ms: number;
  guardrails_ms: number;
  tool_ms: number;
  launch_ms: number;
}

export interface AiModelRow {
  provider: string;
  model: string;
  calls: number;
  traces: number;
  errors: number;
  error_rate: number;
  avg_duration_ms: number | null;
  p95_duration_ms: number | null;
  avg_ttft_ms: number | null;
  avg_prefill_ms: number | null;
  avg_decode_ms: number | null;
  avg_overhead_ms: number | null;
  avg_guardrails_ms: number | null;
  gpu_efficiency_pct: number | null;
  avg_prefill_tok_s: number | null;
  avg_decode_tok_s: number | null;
  input_tokens: number;
  cache_read_tokens: number;
  cache_hit_rate: number;
  output_tokens: number;
  reasoning_tokens: number;
  draft_accept_rate: number | null;
  cost_usd: number;
}

export interface AiToolRow {
  name: string;
  calls: number;
  traces: number;
  errors: number;
  error_rate: number;
  total_duration_ms: number;
  avg_duration_ms: number | null;
  p95_duration_ms: number | null;
  max_duration_ms: number | null;
}

export interface AiUserRow {
  user_id: string;
  rybbit_user_id: string | null;
  user_display_name: string | null;
  traces: number;
  generations: number;
  tool_calls: number;
  errors: number;
  input_tokens: number;
  cache_read_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cache_hit_rate: number;
  total_generation_ms: number;
  cost_usd: number;
}

export interface AiTraceRow {
  trace_id: string;
  trace_name: string;
  status_code: "ok" | "warning" | "error";
  status_message: string;
  user_id: string;
  rybbit_user_id: string | null;
  user_display_name: string | null;
  session_id: string;
  model: string;
  provider: string;
  tags: string[];
  start_time: string;
  end_time: string;
  duration_ms: number;
  span_count: number;
  generations: number;
  tool_calls: number;
  error_spans: number;
  input_tokens: number;
  cache_read_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  cache_hit_rate: number;
  cost_usd: number;
  generation_ms: number;
  prefill_ms: number;
  decode_ms: number;
  overhead_ms: number;
  guardrails_ms: number;
  tool_ms: number;
  launch_ms: number;
  gpu_efficiency_pct: number | null;
  avg_ttft_ms: number | null;
  avg_prefill_tok_s: number | null;
  avg_decode_tok_s: number | null;
  input_preview: string;
}

export interface AiTracesResponse {
  data: AiTraceRow[];
  totalCount: number;
}

export interface AiTraceSpan {
  trace_id: string;
  span_id: string;
  parent_span_id: string;
  name: string;
  observation_type: "agent" | "generation" | "tool" | "span" | "guardrails" | "event" | string;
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
  status_code: "ok" | "warning" | "error" | string;
  status_message: string;
  http_status: number | null;
  attempts: number;
  finish_reason: string;
  input: string;
  output: string;
  metadata: Record<string, unknown>;
}

export interface AiBottleneckInsight {
  kind: "overhead" | "guardrails" | "tools" | "cache_miss" | "launch" | "errors";
  severity: "warning" | "error" | "info";
  value_ms?: number;
  share_pct?: number;
  per_turn_ms?: number;
  count?: number;
  detail: string;
}

export interface AiTraceSummary {
  trace_id: string;
  trace_name: string;
  status_code: "ok" | "warning" | "error";
  status_message: string;
  user_id: string;
  rybbit_user_id: string | null;
  user_display_name: string | null;
  session_id: string;
  models: string[];
  providers: string[];
  tags: string[];
  start_time: string;
  end_time: string;
  start_ms: number;
  end_ms: number;
  total_wall_ms: number;
  turns: number;
  profiled_turns: number;
  tool_calls: number;
  error_count: number;
  breakdown: {
    generation_wall_ms: number;
    gpu_ms: number;
    prefill_ms: number;
    decode_ms: number;
    overhead_ms: number;
    guardrails_ms: number;
    queue_ms: number;
    tool_ms: number;
    launch_ms: number;
    agent_gap_ms: number;
    gpu_efficiency_pct: number | null;
    overhead_pct: number | null;
    avg_overhead_per_turn_ms: number | null;
    avg_ttft_ms: number | null;
    avg_prefill_tok_s: number | null;
    avg_decode_tok_s: number | null;
  };
  tokens: {
    input_tokens: number;
    cache_read_tokens: number;
    cache_write_tokens: number;
    output_tokens: number;
    reasoning_tokens: number;
    total_tokens: number;
    cache_hit_rate: number;
    draft_tokens: number;
    draft_accepted_tokens: number;
    draft_accept_rate: number | null;
    cost_usd: number;
  };
  insights: AiBottleneckInsight[];
}

export interface AiTraceDetail {
  summary: AiTraceSummary;
  spans: AiTraceSpan[];
}
