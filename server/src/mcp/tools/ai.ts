import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { RybbitApiClient } from "../apiClient.js";
import { siteIdInput, TIME_BUCKETS, timeInputs } from "../inputs.js";
import { ok, readOnly, siteQuery, type ScopeCheck, type ToolGuard } from "./shared.js";

const looseOutput = z.object({ data: z.any().optional(), totalCount: z.number().optional() }).passthrough();

export function registerAiTools(
  server: McpServer,
  api: RybbitApiClient,
  guard: ToolGuard,
  allowed: ScopeCheck
): void {
  if (!allowed("analytics", "read")) return;

  server.registerTool(
    "get_ai_overview",
    {
      title: "AI observability overview",
      description:
        "Aggregated AI/LLM telemetry KPIs for a site: runs (traces), LLM turns, tool calls, tokens, cache hit rate, latency percentiles (p50/p95/p99, TTFT), and millisecond bottleneck decomposition (GPU prefill, GPU decode, wrapper/tokenization overhead, Guardrails, tools, workspace launch).",
      inputSchema: {
        site_id: siteIdInput,
        ...timeInputs,
        model: z.string().optional().describe("Filter by model name."),
        provider: z.string().optional().describe("Filter by provider id."),
        user_id: z.string().optional().describe("Filter by user id/login."),
        status: z.enum(["ok", "warning", "error"]).optional().describe("Filter by span status."),
      },
      outputSchema: looseOutput,
      annotations: readOnly,
    },
    guard(async ({ site_id, model, provider, user_id, status, ...rest }) =>
      ok(
        await api.call("GET", `/sites/${site_id}/ai/overview`, {
          query: { ...siteQuery(rest), model, provider, user_id, status },
        })
      )
    )
  );

  server.registerTool(
    "get_ai_traces",
    {
      title: "List AI traces (runs)",
      description:
        "Paginated list of AI runs/traces with millisecond timing decomposition (prefill, decode, overhead, guardrails, tools), turn counts, tokens, and cache hit rate. Sort by `duration_ms` or `overhead_ms` to find bottlenecks.",
      inputSchema: {
        site_id: siteIdInput,
        ...timeInputs,
        model: z.string().optional(),
        provider: z.string().optional(),
        user_id: z.string().optional(),
        status: z.enum(["ok", "warning", "error"]).optional(),
        search: z.string().optional().describe("Search trace id, name, user, model, or error text."),
        sort_by: z.enum(["start_time", "duration_ms", "overhead_ms", "total_tokens", "generations"]).optional(),
        sort_dir: z.enum(["asc", "desc"]).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        page: z.number().int().min(1).optional(),
      },
      outputSchema: looseOutput,
      annotations: readOnly,
    },
    guard(async ({ site_id, model, provider, user_id, status, search, sort_by, sort_dir, limit, page, ...rest }) =>
      ok(
        await api.call("GET", `/sites/${site_id}/ai/traces`, {
          query: { ...siteQuery(rest), model, provider, user_id, status, search, sort_by, sort_dir, limit, page },
        })
      )
    )
  );

  server.registerTool(
    "get_ai_trace_detail",
    {
      title: "AI trace millisecond breakdown",
      description:
        "Full span-by-span waterfall and automated bottleneck analysis for one AI trace/run: wall time vs GPU prefill vs GPU decode vs wrapper/tokenization overhead vs Guardrails vs tools vs launch.",
      inputSchema: {
        site_id: siteIdInput,
        trace_id: z.string().min(1).describe("The trace_id (run id hex) to inspect."),
      },
      outputSchema: looseOutput,
      annotations: readOnly,
    },
    guard(async ({ site_id, trace_id }) =>
      ok(await api.call("GET", `/sites/${site_id}/ai/traces/${encodeURIComponent(trace_id)}`))
    )
  );

  server.registerTool(
    "get_ai_models",
    {
      title: "AI model performance",
      description:
        "Per-model latency, TTFT, GPU prefill/decode tok/s, GPU efficiency %, wrapper overhead, cache hit rate, speculative draft acceptance %, and error rates.",
      inputSchema: {
        site_id: siteIdInput,
        ...timeInputs,
        provider: z.string().optional(),
        user_id: z.string().optional(),
      },
      outputSchema: looseOutput,
      annotations: readOnly,
    },
    guard(async ({ site_id, provider, user_id, ...rest }) =>
      ok(
        await api.call("GET", `/sites/${site_id}/ai/models`, {
          query: { ...siteQuery(rest), provider, user_id },
        })
      )
    )
  );

  server.registerTool(
    "get_ai_tools",
    {
      title: "AI tool latency and errors",
      description: "Per-tool call counts, total time, avg/p95/max duration, and error rate.",
      inputSchema: {
        site_id: siteIdInput,
        ...timeInputs,
        user_id: z.string().optional(),
      },
      outputSchema: looseOutput,
      annotations: readOnly,
    },
    guard(async ({ site_id, user_id, ...rest }) =>
      ok(
        await api.call("GET", `/sites/${site_id}/ai/tools`, {
          query: { ...siteQuery(rest), user_id },
        })
      )
    )
  );

  server.registerTool(
    "get_ai_time_series",
    {
      title: "AI observability time series",
      description: "Bucketed AI traces, turns, tokens, latency, and prefill/decode/overhead/guardrails breakdown over time.",
      inputSchema: {
        site_id: siteIdInput,
        ...timeInputs,
        bucket: z.enum(TIME_BUCKETS).optional(),
        model: z.string().optional(),
        provider: z.string().optional(),
      },
      outputSchema: looseOutput,
      annotations: readOnly,
    },
    guard(async ({ site_id, bucket, model, provider, ...rest }) =>
      ok(
        await api.call("GET", `/sites/${site_id}/ai/time-series`, {
          query: { ...siteQuery(rest), bucket, model, provider },
        })
      )
    )
  );
}
