"use client";

import { AlertCircle, AlertTriangle, ArrowUpDown, ArrowUpRight, CheckCircle2, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useExtracted } from "next-intl";
import Link from "next/link";
import { useState } from "react";
import type { AiTraceRow } from "@/api/analytics/endpoints/ai";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatDurationMs, formatPercent, formatTimestampMs, formatTokens } from "../utils/formatters";
import { BreakdownBar } from "./BreakdownBar";

interface AiTracesTableProps {
  traces: AiTraceRow[];
  totalCount: number;
  isLoading: boolean;
  isFetching: boolean;
  page: number;
  pageSize: number;
  search: string;
  status: string;
  sortBy: string;
  onPageChange: (page: number) => void;
  onSearchChange: (value: string) => void;
  onStatusChange: (status: string) => void;
  onSortChange: (sortBy: string) => void;
  onSelectTrace: (traceId: string) => void;
  getUserProfileHref?: (rybbitUserId: string) => string;
}

export function AiTracesTable({
  traces,
  totalCount,
  isLoading,
  isFetching,
  page,
  pageSize,
  search,
  status,
  sortBy,
  onPageChange,
  onSearchChange,
  onStatusChange,
  onSortChange,
  onSelectTrace,
  getUserProfileHref,
}: AiTracesTableProps) {
  const t = useExtracted();
  const [draftSearch, setDraftSearch] = useState(search);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    onSearchChange(draftSearch.trim());
    onPageChange(1);
  };

  return (
    <div className="rounded-lg border border-neutral-150 bg-white dark:border-neutral-850 dark:bg-neutral-900">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-150 px-3.5 py-2.5 dark:border-neutral-850">
        <form onSubmit={submitSearch} className="relative flex min-w-[220px] flex-1 max-w-sm items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-neutral-400" />
          <Input
            value={draftSearch}
            onChange={e => setDraftSearch(e.target.value)}
            placeholder={t("Search trace ID, user, model, error…")}
            className="h-8 pl-8 text-xs"
          />
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-neutral-200 bg-neutral-50 p-0.5 dark:border-neutral-800 dark:bg-neutral-950">
            {(
              [
                ["", t("All")],
                ["ok", t("OK")],
                ["error", t("Errors")],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val || "all"}
                type="button"
                onClick={() => {
                  onStatusChange(val);
                  onPageChange(1);
                }}
                className={cn(
                  "rounded px-2 py-1 text-xs font-medium transition-colors cursor-pointer",
                  status === val
                    ? "bg-white text-neutral-900 dark:bg-neutral-800 dark:text-neutral-50"
                    : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1 text-xs dark:border-neutral-800 dark:bg-neutral-950">
            <ArrowUpDown className="h-3 w-3 text-neutral-400" />
            <select
              value={sortBy}
              onChange={e => {
                onSortChange(e.target.value);
                onPageChange(1);
              }}
              className="bg-transparent text-xs font-medium text-neutral-800 focus:outline-none dark:text-neutral-200"
            >
              <option value="start_time">{t("Newest")}</option>
              <option value="duration_ms">{t("Slowest")}</option>
              <option value="overhead_ms">{t("Highest Overhead")}</option>
              <option value="total_tokens">{t("Most Tokens")}</option>
              <option value="generations">{t("Most Turns")}</option>
            </select>
          </div>
        </div>
      </div>

      <div className={cn("overflow-x-auto transition-opacity", isFetching && !isLoading && "opacity-65")}>
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-neutral-150 text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:border-neutral-850 dark:text-neutral-400">
              <th className="px-3.5 py-2">{t("Trace")}</th>
              <th className="px-3 py-2">{t("User / Model")}</th>
              <th className="px-3 py-2 text-right">{t("Turns / Tools")}</th>
              <th className="px-3 py-2 text-right">{t("Tokens / Cache")}</th>
              <th className="px-3 py-2 text-right">{t("Duration")}</th>
              <th className="px-3 py-2 min-w-[170px]">{t("Latency Split")}</th>
              <th className="px-3.5 py-2 text-right">{t("Started")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-150 dark:divide-neutral-850">
            {isLoading ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr key={idx}>
                  <td colSpan={7} className="px-3.5 py-2.5">
                    <Skeleton className="h-7 w-full rounded" />
                  </td>
                </tr>
              ))
            ) : traces.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-neutral-500 dark:text-neutral-400">
                  {t("No AI traces match the current filters.")}
                </td>
              </tr>
            ) : (
              traces.map(trace => {
                const overheadRatio =
                  trace.generation_ms > 0 ? (trace.overhead_ms / trace.generation_ms) * 100 : 0;
                return (
                  <tr
                    key={trace.trace_id}
                    onClick={() => onSelectTrace(trace.trace_id)}
                    className="cursor-pointer transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-850/70"
                  >
                    <td className="px-3.5 py-2.5 max-w-[260px]">
                      <div className="flex items-center gap-1.5">
                        {trace.status_code === "error" ? (
                          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-500" />
                        ) : trace.status_code === "warning" ? (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        )}
                        <span className="truncate font-medium text-neutral-900 dark:text-neutral-100">
                          {trace.trace_name || trace.trace_id.slice(0, 8)}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-neutral-500">
                          {trace.trace_id.slice(0, 8)}
                        </span>
                      </div>
                      {(trace.status_message || trace.input_preview) && (
                        <div
                          className={cn(
                            "mt-0.5 truncate text-[11px]",
                            trace.status_code === "error"
                              ? "text-red-500/90 dark:text-red-400"
                              : "text-neutral-500 dark:text-neutral-400"
                          )}
                        >
                          {trace.status_code === "error" && trace.status_message
                            ? trace.status_message
                            : trace.input_preview}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-2.5 max-w-[200px]">
                      <div className="truncate font-medium text-neutral-800 dark:text-neutral-200">
                        {trace.model || "—"}
                      </div>
                      <div className="flex items-center gap-1 truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                        {trace.rybbit_user_id && getUserProfileHref ? (
                          <Link
                            href={getUserProfileHref(trace.rybbit_user_id)}
                            prefetch={false}
                            onClick={e => e.stopPropagation()}
                            title={trace.user_id}
                            className="inline-flex min-w-0 items-center gap-0.5 truncate text-emerald-600 hover:underline dark:text-emerald-400"
                          >
                            <span className="truncate">{trace.user_display_name || trace.user_id}</span>
                            <ArrowUpRight className="h-2.5 w-2.5 shrink-0" />
                          </Link>
                        ) : (
                          <span className="truncate">{trace.user_display_name || trace.user_id || "—"}</span>
                        )}
                        {trace.provider ? <span className="shrink-0">· {trace.provider}</span> : null}
                      </div>
                    </td>

                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <div className="font-medium text-neutral-900 dark:text-neutral-100">
                        {trace.generations}
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        {trace.tool_calls} {t("tools")}
                      </div>
                    </td>

                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <div className="font-medium text-neutral-900 dark:text-neutral-100">
                        {formatTokens(trace.total_tokens)}
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        {trace.input_tokens > 0 ? `${formatPercent(trace.cache_hit_rate)} cache` : "—"}
                      </div>
                    </td>

                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                        {formatDurationMs(trace.duration_ms)}
                      </div>
                      {trace.overhead_ms > 0 && (
                        <div
                          className={cn(
                            "text-[11px]",
                            overheadRatio >= 20
                              ? "text-red-500"
                              : overheadRatio >= 12
                                ? "text-amber-500 dark:text-amber-400"
                                : "text-neutral-500 dark:text-neutral-400"
                          )}
                        >
                          {t("ovh {ms}", { ms: formatDurationMs(trace.overhead_ms) })}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-2.5">
                      <BreakdownBar
                        prefill_ms={trace.prefill_ms}
                        decode_ms={trace.decode_ms}
                        overhead_ms={trace.overhead_ms}
                        guardrails_ms={trace.guardrails_ms}
                        tool_ms={trace.tool_ms}
                        launch_ms={trace.launch_ms}
                        generation_ms={trace.generation_ms}
                        heightClass="h-2"
                      />
                      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-neutral-500">
                        <span>
                          {trace.gpu_efficiency_pct !== null ? `GPU ${formatPercent(trace.gpu_efficiency_pct)}` : ""}
                        </span>
                        <span>{trace.avg_ttft_ms !== null ? `TTFT ${formatDurationMs(trace.avg_ttft_ms)}` : ""}</span>
                      </div>
                    </td>

                    <td className="px-3.5 py-2.5 text-right tabular-nums text-neutral-500 dark:text-neutral-400 whitespace-nowrap">
                      {formatTimestampMs(trace.start_time)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {totalCount > pageSize && (
        <div className="flex items-center justify-between border-t border-neutral-150 px-3.5 py-2 text-xs text-neutral-500 dark:border-neutral-850 dark:text-neutral-400">
          <span className="tabular-nums">
            {t("Page {page} of {totalPages} ({count} traces)", {
              page: String(page),
              totalPages: String(totalPages),
              count: totalCount.toLocaleString(),
            })}
          </span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
