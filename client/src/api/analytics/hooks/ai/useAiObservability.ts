import type { TimeBucket } from "@rybbit/shared";
import { useAnalyticsQuery } from "../../useAnalyticsQuery";
import type {
  AiModelRow,
  AiOverview,
  AiTimeSeriesPoint,
  AiToolRow,
  AiTraceDetail,
  AiTracesResponse,
  AiUserRow,
} from "../../endpoints/ai";

export interface AiQueryFilters {
  model?: string;
  provider?: string;
  scope?: "runs" | "gpu" | "all";
  user_id?: string;
  status?: string;
  search?: string;
}

function cleanParams(obj: Record<string, string | number | undefined>) {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== "") out[k] = v;
  }
  return out;
}

export function useAiOverview(filters: AiQueryFilters = {}, options?: { enabled?: boolean }) {
  return useAnalyticsQuery<AiOverview>({
    key: ["ai-overview", filters],
    path: "ai/overview",
    params: cleanParams({ ...filters }),
    useFilters: false,
    enabled: options?.enabled,
    staleTime: 15_000,
  });
}

export function useAiTimeSeries(bucket: TimeBucket, filters: AiQueryFilters = {}) {
  return useAnalyticsQuery<AiTimeSeriesPoint[]>({
    key: ["ai-time-series", bucket, filters],
    path: "ai/time-series",
    params: cleanParams({ bucket, ...filters }),
    useFilters: false,
    staleTime: 15_000,
  });
}

export function useAiModels(filters: AiQueryFilters = {}) {
  return useAnalyticsQuery<AiModelRow[]>({
    key: ["ai-models", filters],
    path: "ai/models",
    params: cleanParams({ ...filters }),
    useFilters: false,
    staleTime: 15_000,
  });
}

export function useAiTools(filters: AiQueryFilters = {}) {
  return useAnalyticsQuery<AiToolRow[]>({
    key: ["ai-tools", filters],
    path: "ai/tools",
    params: cleanParams({ ...filters }),
    useFilters: false,
    staleTime: 15_000,
  });
}

export function useAiUsers(filters: AiQueryFilters = {}) {
  return useAnalyticsQuery<AiUserRow[]>({
    key: ["ai-users", filters],
    path: "ai/users",
    params: cleanParams({ ...filters }),
    useFilters: false,
    staleTime: 15_000,
  });
}

export function useAiTraces(
  params: AiQueryFilters & { sort_by?: string; sort_dir?: string; limit?: number; page?: number },
  options?: { enabled?: boolean }
) {
  return useAnalyticsQuery<AiTracesResponse>({
    key: ["ai-traces", params],
    path: "ai/traces",
    params: cleanParams({ ...params }),
    useFilters: false,
    unwrap: false,
    enabled: options?.enabled,
    staleTime: 15_000,
  });
}

export function useAiTraceDetail(traceId: string | null | undefined) {
  return useAnalyticsQuery<AiTraceDetail>({
    key: ["ai-trace-detail", traceId],
    path: `ai/traces/${encodeURIComponent(traceId ?? "")}`,
    useTime: false,
    useFilters: false,
    enabled: Boolean(traceId),
    staleTime: 30_000,
  });
}
