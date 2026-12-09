import { describe, expect, it } from "vitest";
import { parseNativeObservations, parseOtlpTraces } from "./otlpParser.js";

describe("parseOtlpTraces", () => {
  it("parses Octopus/Langfuse OTLP generation spans with Strata GPU timings and computes overhead", () => {
    const startMs = Date.parse("2026-12-08T21:33:00.000Z");
    const firstMs = Date.parse("2026-12-08T21:33:01.650Z");
    const endMs = Date.parse("2026-12-08T21:33:04.800Z"); // 4800ms total wall time

    const payload = {
      resourceSpans: [
        {
          resource: {
            attributes: [
              { key: "service.name", value: { stringValue: "octopus-accounts" } },
              { key: "service.version", value: { stringValue: "v1.0.2" } },
              { key: "deployment.environment.name", value: { stringValue: "production" } },
            ],
          },
          scopeSpans: [
            {
              scope: { name: "octopus" },
              spans: [
                {
                  traceId: "6f74b0e9111122223333444455556666",
                  spanId: "aaaa1111bbbb2222",
                  parentSpanId: "0000111122223333",
                  name: "local/strata",
                  startTimeUnixNano: `${BigInt(startMs) * 1_000_000n}`,
                  endTimeUnixNano: `${BigInt(endMs) * 1_000_000n}`,
                  status: { code: 1 },
                  attributes: [
                    { key: "langfuse.observation.type", value: { stringValue: "generation" } },
                    { key: "langfuse.session.id", value: { stringValue: "conv-123" } },
                    { key: "langfuse.user.id", value: { stringValue: "rkhomutov" } },
                    { key: "langfuse.observation.model.name", value: { stringValue: "strata" } },
                    { key: "langfuse.observation.metadata.provider", value: { stringValue: "local" } },
                    { key: "langfuse.observation.metadata.account", value: { stringValue: "gpu-01" } },
                    { key: "langfuse.observation.metadata.status", value: { intValue: 200 } },
                    { key: "langfuse.observation.metadata.attempts", value: { intValue: 1 } },
                    {
                      key: "langfuse.observation.usage_details",
                      value: {
                        stringValue: JSON.stringify({
                          input: 2000,
                          input_cached_tokens: 198000,
                          output: 350,
                          output_reasoning_tokens: 120,
                        }),
                      },
                    },
                    {
                      key: "langfuse.observation.completion_start_time",
                      value: { stringValue: new Date(firstMs).toISOString() },
                    },
                    { key: "octopus.timing.prefill_ms", value: { doubleValue: 620.5 } },
                    { key: "octopus.timing.decode_ms", value: { doubleValue: 3150.0 } },
                    { key: "octopus.timing.guardrails_ms", value: { doubleValue: 18.5 } },
                    { key: "octopus.timing.prefill_tok_s", value: { doubleValue: 3223.2 } },
                    { key: "octopus.timing.decode_tok_s", value: { doubleValue: 111.1 } },
                    { key: "octopus.speculative.draft_n", value: { intValue: 400 } },
                    { key: "octopus.speculative.draft_accepted", value: { intValue: 280 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const rows = parseOtlpTraces(1, payload);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.site_id).toBe(1);
    expect(row.trace_id).toBe("6f74b0e9111122223333444455556666");
    expect(row.observation_type).toBe("generation");
    expect(row.service_name).toBe("octopus-accounts");
    expect(row.user_id).toBe("rkhomutov");
    expect(row.session_id).toBe("conv-123");
    expect(row.model).toBe("strata");
    expect(row.provider).toBe("local");
    expect(row.duration_ms).toBe(4800);
    expect(row.ttft_ms).toBe(1650);
    expect(row.prefill_ms).toBe(620.5);
    expect(row.decode_ms).toBe(3150);
    expect(row.guardrails_ms).toBe(18.5);
    // 4800 - 620.5 - 3150 - 18.5 = 1011ms wrapper/tokenization overhead!
    expect(row.overhead_ms).toBe(1011);
    expect(row.input_tokens).toBe(200000);
    expect(row.cache_read_tokens).toBe(198000);
    expect(row.output_tokens).toBe(350);
    expect(row.reasoning_tokens).toBe(120);
    expect(row.total_tokens).toBe(200350);
    expect(row.draft_tokens).toBe(400);
    expect(row.draft_accepted_tokens).toBe(280);
    expect(row.status_code).toBe("ok");
  });

  it("parses standard OTel gen_ai spans and marks OTLP ERROR spans properly", () => {
    const startMs = Date.parse("2026-12-08T21:40:00.000Z");
    const endMs = startMs + 250;
    const rows = parseOtlpTraces(2, {
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                {
                  traceId: "t1",
                  spanId: "s1",
                  name: "chat completions",
                  startTimeUnixNano: `${BigInt(startMs) * 1_000_000n}`,
                  endTimeUnixNano: `${BigInt(endMs) * 1_000_000n}`,
                  status: { code: 2, message: "rate limited" },
                  attributes: [
                    { key: "gen_ai.provider.name", value: { stringValue: "anthropic" } },
                    { key: "gen_ai.request.model", value: { stringValue: "claude-sonnet-4" } },
                    { key: "gen_ai.usage.input_tokens", value: { intValue: 1500 } },
                    { key: "gen_ai.usage.output_tokens", value: { intValue: 0 } },
                    { key: "http.response.status_code", value: { intValue: 429 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]!.observation_type).toBe("generation");
    expect(rows[0]!.status_code).toBe("error");
    expect(rows[0]!.status_message).toBe("rate limited");
    expect(rows[0]!.http_status).toBe(429);
    expect(rows[0]!.input_tokens).toBe(1500);
  });

  it("parses native JSON observations and derives missing overhead_ms", () => {
    const rows = parseNativeObservations(1, {
      observations: [
        {
          trace_id: "run-1",
          span_id: "gen-1",
          name: "local/strata",
          observation_type: "generation",
          model: "strata",
          provider: "local",
          start_time: "2026-12-08T21:35:00.000Z",
          duration_ms: 2000,
          prefill_ms: 400,
          decode_ms: 1100,
          guardrails_ms: 20,
          input_tokens: 50000,
          output_tokens: 200,
          cache_read_tokens: 48000,
        },
      ],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]!.overhead_ms).toBe(480);
    expect(rows[0]!.total_tokens).toBe(50200);
  });
});
