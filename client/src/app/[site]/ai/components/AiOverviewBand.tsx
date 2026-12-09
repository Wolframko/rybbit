"use client";

import { Activity, AlertTriangle, Clock, Cpu, Gauge, Layers } from "lucide-react";
import { useExtracted } from "next-intl";
import type { AiOverview } from "@/api/analytics/endpoints/ai";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatDurationMs, formatPercent, formatTokens, formatTokPerSec } from "../utils/formatters";
import { BreakdownBar } from "./BreakdownBar";

interface AiOverviewBandProps {
  data: AiOverview | undefined;
  isLoading: boolean;
}

const CELL = "min-w-0 bg-white px-3.5 py-2.5 text-left dark:bg-neutral-900";
const LABEL =
  "flex min-w-0 items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400";

export function AiOverviewBand({ data, isLoading }: AiOverviewBandProps) {
  const t = useExtracted();

  const cells = [
    {
      key: "runs",
      icon: Activity,
      label: t("Runs / Turns"),
      value: data ? `${data.traces.toLocaleString()} / ${data.generations.toLocaleString()}` : "—",
      sub: data
        ? t("{turns} turns/run · {tools} tools", {
            turns: data.avg_turns_per_trace.toFixed(1),
            tools: data.tool_calls.toLocaleString(),
          })
        : "—",
      tone: "default" as const,
    },
    {
      key: "tokens",
      icon: Layers,
      label: t("Tokens & Cache"),
      value: data ? formatTokens(data.total_tokens) : "—",
      sub: data
        ? t("{pct} cache hit · {out} out", {
            pct: formatPercent(data.cache_hit_rate),
            out: formatTokens(data.output_tokens),
          })
        : "—",
      tone: "default" as const,
    },
    {
      key: "latency",
      icon: Clock,
      label: t("Run P50 / P95"),
      value: data ? `${formatDurationMs(data.p50_trace_ms)} / ${formatDurationMs(data.p95_trace_ms)}` : "—",
      sub: data
        ? t("TTFT avg {ttft} · turn avg {turn}", {
            ttft: formatDurationMs(data.avg_ttft_ms),
            turn: formatDurationMs(data.avg_generation_ms),
          })
        : "—",
      tone: "default" as const,
    },
    {
      key: "speed",
      icon: Gauge,
      label: t("GPU Speed"),
      value: data ? formatTokPerSec(data.avg_decode_tok_s) : "—",
      sub: data
        ? t("Prefill {pp}{draft}", {
            pp: formatTokPerSec(data.avg_prefill_tok_s),
            draft: data.draft_accept_rate !== null ? ` · draft ${formatPercent(data.draft_accept_rate)}` : "",
          })
        : "—",
      tone: "default" as const,
    },
    {
      key: "efficiency",
      icon: Cpu,
      label: t("GPU Efficiency"),
      value: data?.gpu_efficiency_pct !== null && data?.gpu_efficiency_pct !== undefined
        ? formatPercent(data.gpu_efficiency_pct)
        : "—",
      sub: data?.overhead_pct !== null && data?.overhead_pct !== undefined
        ? t("Overhead {pct} ({ms}/turn)", {
            pct: formatPercent(data.overhead_pct),
            ms: formatDurationMs(data.avg_overhead_per_turn_ms),
          })
        : t("No GPU timings yet"),
      tone:
        data?.overhead_pct !== null && data?.overhead_pct !== undefined
          ? data.overhead_pct >= 20
            ? ("error" as const)
            : data.overhead_pct >= 12
              ? ("warning" as const)
              : ("success" as const)
          : ("default" as const),
    },
    {
      key: "errors",
      icon: AlertTriangle,
      label: t("Error Rate"),
      value: data ? formatPercent(data.error_rate) : "—",
      sub: data
        ? t("{traces} runs · {tools} tools", {
            traces: data.error_traces.toLocaleString(),
            tools: data.error_tools.toLocaleString(),
          })
        : "—",
      tone: data && data.error_rate > 5 ? ("error" as const) : data && data.error_rate > 0 ? ("warning" as const) : ("default" as const),
    },
  ];

  const hasTimingBreakdown =
    data &&
    (data.total_generation_ms > 0 || data.total_tool_ms > 0 || data.total_launch_ms > 0);

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-lg border border-neutral-150 dark:border-neutral-850">
        <div className="grid grid-cols-2 gap-px bg-neutral-150 dark:bg-neutral-850 sm:grid-cols-3 lg:grid-cols-6">
          {cells.map(cell => {
            const Icon = cell.icon;
            return (
              <div key={cell.key} className={CELL}>
                <div className={LABEL}>
                  <Icon className="h-3 w-3 shrink-0" />
                  <span className="truncate">{cell.label}</span>
                </div>
                {isLoading ? (
                  <>
                    <div className="mt-1 flex h-6 items-center">
                      <Skeleton className="h-4 w-20 rounded" />
                    </div>
                    <div className="mt-0.5 flex h-4 items-center">
                      <Skeleton className="h-3 w-28 rounded" />
                    </div>
                  </>
                ) : (
                  <>
                    <div
                      className={cn(
                        "mt-1 truncate text-base font-semibold tabular-nums",
                        cell.tone === "error"
                          ? "text-red-500"
                          : cell.tone === "warning"
                            ? "text-amber-500 dark:text-amber-400"
                            : cell.tone === "success"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-neutral-900 dark:text-neutral-50"
                      )}
                    >
                      {cell.value}
                    </div>
                    <div className="mt-0.5 h-4 truncate text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                      {cell.sub}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {hasTimingBreakdown && (
        <div className="rounded-lg border border-neutral-150 bg-white p-4 dark:border-neutral-850 dark:bg-neutral-900">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                {t("Latency Decomposition")}
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {t("Where wall time goes across GPU prefill, GPU decode, wrapper/tokenization overhead, Guardrails, and tools")}
              </p>
            </div>
            {data.overhead_pct !== null && data.overhead_pct >= 12 && (
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium tabular-nums",
                  data.overhead_pct >= 20
                    ? "bg-red-500/15 text-red-500 dark:text-red-400"
                    : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                )}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                {t("Overhead {pct} ({ms}/turn)", {
                  pct: formatPercent(data.overhead_pct),
                  ms: formatDurationMs(data.avg_overhead_per_turn_ms),
                })}
              </span>
            )}
          </div>
          <BreakdownBar
            prefill_ms={data.total_prefill_ms}
            decode_ms={data.total_decode_ms}
            overhead_ms={data.total_overhead_ms}
            guardrails_ms={data.total_guardrails_ms}
            tool_ms={data.total_tool_ms}
            launch_ms={data.total_launch_ms}
            generation_ms={data.total_generation_ms}
            heightClass="h-3"
            showLegend
          />
        </div>
      )}
    </div>
  );
}
