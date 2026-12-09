"use client";

import { AlertCircle, AlertTriangle, CheckCircle2 } from "lucide-react";
import { useExtracted } from "next-intl";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAiOverview, useAiTraces } from "@/api/analytics/hooks/ai/useAiObservability";
import { BreakdownBar } from "@/app/[site]/ai/components/BreakdownBar";
import { formatDurationMs, formatPercent, formatTimestampMs, formatTokens } from "@/app/[site]/ai/utils/formatters";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useStore } from "@/lib/store";
import { OpenInLink, ProfileCardHeader } from "./ProfileCard";

/**
 * AI Observability summary and recent runs for an identified Rybbit user.
 * Renders nothing when the user has no AI telemetry in the selected period so
 * non-AI sites and anonymous profiles stay clean.
 */
export function UserAiActivity({ userId }: { userId: string }) {
  const t = useExtracted();
  const { site } = useParams();
  const privateKey = useStore(state => state.privateKey);
  const enabled = Boolean(userId);

  const overview = useAiOverview({ user_id: userId }, { enabled });
  const traces = useAiTraces({ user_id: userId, sort_by: "start_time", sort_dir: "desc", limit: 5, page: 1 }, { enabled });

  if (!enabled) return null;

  const isLoading = overview.isLoading || traces.isLoading;
  const runCount = overview.data?.traces ?? 0;

  if (!isLoading && runCount === 0) {
    return null;
  }

  const siteStr = Array.isArray(site) ? site[0] : site;
  const aiBase = privateKey ? `/${siteStr}/${privateKey}/ai` : `/${siteStr}/ai`;
  const openAiHref = `${aiBase}?user_id=${encodeURIComponent(userId)}`;

  return (
    <Card>
      <div className="p-4 space-y-3">
        <ProfileCardHeader
          title={t("AI Activity")}
          note={
            overview.data
              ? t("{runs} runs · {turns} turns · {tools} tools", {
                  runs: overview.data.traces.toLocaleString(),
                  turns: overview.data.generations.toLocaleString(),
                  tools: overview.data.tool_calls.toLocaleString(),
                })
              : undefined
          }
          right={<OpenInLink href={openAiHref}>{t("Open in AI Observability")}</OpenInLink>}
        />

        {isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-12 w-full rounded" />
            <Skeleton className="h-24 w-full rounded" />
          </div>
        ) : overview.data ? (
          <>
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-neutral-150 bg-neutral-150 dark:border-neutral-850 dark:bg-neutral-850 sm:grid-cols-4">
              <div className="bg-white px-3 py-2 dark:bg-neutral-900">
                <div className="text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  {t("Tokens")}
                </div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
                  {formatTokens(overview.data.total_tokens)}
                </div>
                <div className="text-[11px] tabular-nums text-neutral-500">
                  {t("{pct} cache hit", { pct: formatPercent(overview.data.cache_hit_rate) })}
                </div>
              </div>
              <div className="bg-white px-3 py-2 dark:bg-neutral-900">
                <div className="text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  {t("Run P50 / P95")}
                </div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
                  {formatDurationMs(overview.data.p50_trace_ms)} / {formatDurationMs(overview.data.p95_trace_ms)}
                </div>
                <div className="text-[11px] tabular-nums text-neutral-500">
                  TTFT {formatDurationMs(overview.data.avg_ttft_ms)}
                </div>
              </div>
              <div className="bg-white px-3 py-2 dark:bg-neutral-900">
                <div className="text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  {t("Model Time")}
                </div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
                  {formatDurationMs(overview.data.total_generation_ms)}
                </div>
                <div className="text-[11px] tabular-nums text-neutral-500">
                  {overview.data.total_guardrails_ms > 0
                    ? `Guardrails ${formatDurationMs(overview.data.total_guardrails_ms)}`
                    : `${formatDurationMs(overview.data.avg_generation_ms)} / ${t("turn")}`}
                </div>
              </div>
              <div className="bg-white px-3 py-2 dark:bg-neutral-900">
                <div className="text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  {t("Error Rate")}
                </div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
                  {formatPercent(overview.data.error_rate)}
                </div>
                <div className="text-[11px] tabular-nums text-neutral-500">
                  {overview.data.error_traces} {t("runs")}
                </div>
              </div>
            </div>

            <BreakdownBar
              prefill_ms={overview.data.total_prefill_ms}
              decode_ms={overview.data.total_decode_ms}
              overhead_ms={overview.data.total_overhead_ms}
              guardrails_ms={overview.data.total_guardrails_ms}
              tool_ms={overview.data.total_tool_ms}
              launch_ms={overview.data.total_launch_ms}
              generation_ms={overview.data.total_generation_ms}
              heightClass="h-2"
              showLegend
            />

            {(traces.data?.data?.length ?? 0) > 0 && (
              <div className="divide-y divide-neutral-150 rounded-md border border-neutral-150 dark:divide-neutral-850 dark:border-neutral-850">
                {traces.data!.data.map(trace => (
                  <Link
                    key={trace.trace_id}
                    href={`${aiBase}/${encodeURIComponent(trace.trace_id)}`}
                    prefetch={false}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-850/70"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {trace.status_code === "error" ? (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-500" />
                      ) : trace.status_code === "warning" ? (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate font-medium text-neutral-900 dark:text-neutral-100">
                          {trace.trace_name || trace.trace_id.slice(0, 8)}
                        </div>
                        <div className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                          {trace.model || "—"} · {trace.generations} {t("turns")} · {trace.tool_calls} {t("tools")}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <div className="font-medium text-neutral-900 dark:text-neutral-100">
                        {formatDurationMs(trace.duration_ms)}
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        {formatTokens(trace.total_tokens)} · {formatTimestampMs(trace.start_time)}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </>
        ) : null}
      </div>
    </Card>
  );
}
