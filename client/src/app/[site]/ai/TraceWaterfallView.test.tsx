import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import enMessages from "../../../../messages/en.json";
import type { AiTraceDetail } from "@/api/analytics/endpoints/ai";
import { TraceWaterfallView } from "./components/TraceWaterfallView";

const sampleDetail: AiTraceDetail = {
  summary: {
    trace_id: "6f74b0e9111122223333444455556666",
    trace_name: "chat answer",
    status_code: "ok",
    status_message: "",
    user_id: "rkhomutov",
    rybbit_user_id: "cf37e255-85c9-5196-84a6-290682162e5d",
    user_display_name: "Хомутов Роман",
    session_id: "conv-42",
    models: ["strata"],
    providers: ["local"],
    tags: ["completed", "strata"],
    start_time: "2026-12-08T21:32:58.000Z",
    end_time: "2026-12-08T21:42:16.000Z",
    start_ms: Date.parse("2026-12-08T21:32:58.000Z"),
    end_ms: Date.parse("2026-12-08T21:42:16.000Z"),
    total_wall_ms: 558_000,
    turns: 101,
    profiled_turns: 101,
    tool_calls: 42,
    error_count: 0,
    breakdown: {
      generation_wall_ms: 487_400,
      gpu_ms: 384_300,
      prefill_ms: 64_300,
      decode_ms: 320_000,
      overhead_ms: 103_100,
      guardrails_ms: 2_100,
      queue_ms: 0,
      tool_ms: 52_000,
      launch_ms: 3_400,
      agent_gap_ms: 15_200,
      gpu_efficiency_pct: 78.8,
      overhead_pct: 21.2,
      avg_overhead_per_turn_ms: 1020.8,
      avg_ttft_ms: 1650,
      avg_prefill_tok_s: 3100,
      avg_decode_tok_s: 112.4,
    },
    tokens: {
      input_tokens: 20_200_000,
      cache_read_tokens: 19_800_000,
      cache_write_tokens: 0,
      output_tokens: 36_000,
      reasoning_tokens: 14_000,
      total_tokens: 20_236_000,
      cache_hit_rate: 98.0,
      draft_tokens: 42_000,
      draft_accepted_tokens: 29_400,
      draft_accept_rate: 70.0,
      cost_usd: 0,
    },
    insights: [
      {
        kind: "overhead",
        severity: "error",
        value_ms: 103_100,
        share_pct: 21.2,
        per_turn_ms: 1020.8,
        detail: "103.1s (21.2% of model time, ~1020.8ms/turn) spent outside GPU prefill/decode (tokenization, wrapper, or network)",
      },
    ],
  },
  spans: [
    {
      trace_id: "6f74b0e9111122223333444455556666",
      span_id: "root",
      parent_span_id: "",
      name: "chat answer",
      observation_type: "agent",
      service_name: "octopus-api",
      environment: "production",
      release: "v1.0.2",
      session_id: "conv-42",
      user_id: "rkhomutov",
      trace_name: "chat answer",
      tags: ["completed"],
      start_time: "2026-12-08T21:32:58.000Z",
      end_time: "2026-12-08T21:42:16.000Z",
      duration_ms: 558_000,
      ttft_ms: null,
      prefill_ms: null,
      decode_ms: null,
      guardrails_ms: null,
      overhead_ms: null,
      queue_ms: null,
      prefill_tok_s: null,
      decode_tok_s: null,
      provider: "",
      model: "strata",
      account: "",
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      reasoning_tokens: 0,
      total_tokens: 0,
      draft_tokens: 0,
      draft_accepted_tokens: 0,
      cost_usd: 0,
      status_code: "ok",
      status_message: "",
      http_status: null,
      attempts: 1,
      finish_reason: "",
      input: "Analyze slow run",
      output: "Found 103s wrapper overhead",
      metadata: {},
    },
    {
      trace_id: "6f74b0e9111122223333444455556666",
      span_id: "gen-1",
      parent_span_id: "root",
      name: "local/strata",
      observation_type: "generation",
      service_name: "octopus-accounts",
      environment: "production",
      release: "v1.0.2",
      session_id: "conv-42",
      user_id: "rkhomutov",
      trace_name: "",
      tags: [],
      start_time: "2026-12-08T21:33:01.000Z",
      end_time: "2026-12-08T21:33:05.800Z",
      duration_ms: 4800,
      ttft_ms: 1650,
      prefill_ms: 620,
      decode_ms: 3150,
      guardrails_ms: 20,
      overhead_ms: 1010,
      queue_ms: 0,
      prefill_tok_s: 3200,
      decode_tok_s: 111.1,
      provider: "local",
      model: "strata",
      account: "gpu-01",
      input_tokens: 200_000,
      output_tokens: 350,
      cache_read_tokens: 198_000,
      cache_write_tokens: 0,
      reasoning_tokens: 120,
      total_tokens: 200_350,
      draft_tokens: 400,
      draft_accepted_tokens: 280,
      cost_usd: 0,
      status_code: "ok",
      status_message: "",
      http_status: 200,
      attempts: 1,
      finish_reason: "stop",
      input: "{\"messages\":[]}",
      output: "{\"content\":\"ok\"}",
      metadata: {},
    },
  ],
};

describe("TraceWaterfallView", () => {
  it("renders millisecond breakdown, bottleneck alert, and span tree", () => {
    render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <TraceWaterfallView detail={sampleDetail} isLoading={false} isError={false} onBack={vi.fn()} />
      </NextIntlClientProvider>
    );

    expect(screen.getByText(/103\.1s \(21\.2% of model time/)).toBeDefined();
    expect(screen.getByText("local/strata")).toBeDefined();
    expect(screen.getByText("98.0%")).toBeDefined();
    expect(screen.getAllByText("9m 18s").length).toBeGreaterThanOrEqual(2);

    // Click the generation span to inspect its per-turn GPU prefill / decode / overhead / speculative drafts
    fireEvent.click(screen.getByText("local/strata"));
    expect(screen.getByText("1.65 s")).toBeDefined();
    expect(screen.getByText(/620 ms/)).toBeDefined();
    expect(screen.getByText(/3\.15 s/)).toBeDefined();
    expect(screen.getByText("1.01 s")).toBeDefined();
    expect(screen.getByText(/280\/400/)).toBeDefined();
  });
});
