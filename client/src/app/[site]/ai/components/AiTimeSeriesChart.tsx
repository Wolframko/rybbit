"use client";

import { useState } from "react";
import { useExtracted } from "next-intl";
import type { AiTimeSeriesPoint } from "@/api/analytics/endpoints/ai";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatDurationMs, formatTokens } from "../utils/formatters";

interface AiTimeSeriesChartProps {
  data: AiTimeSeriesPoint[] | undefined;
  isLoading: boolean;
}

type ChartMode = "breakdown" | "tokens" | "volume";

function shortTimeLabel(raw: string): string {
  if (!raw) return "";
  // Format "YYYY-MM-DD HH:MM:SS" -> "MM-DD HH:MM" or "HH:MM"
  const parts = raw.split(/[ T]/);
  if (parts.length < 2) return raw.slice(5);
  const datePart = parts[0]!.slice(5);
  const timePart = parts[1]!.slice(0, 5);
  return timePart === "00:00" ? datePart : `${datePart} ${timePart}`;
}

function unprofiledModelMs(pt: AiTimeSeriesPoint): number {
  const genMs = pt.generation_ms ?? 0;
  const accounted = pt.prefill_ms + pt.decode_ms + pt.overhead_ms + pt.guardrails_ms;
  return Math.max(0, genMs - accounted);
}

function breakdownTotalMs(pt: AiTimeSeriesPoint): number {
  return (
    pt.prefill_ms +
    pt.decode_ms +
    pt.overhead_ms +
    pt.guardrails_ms +
    pt.tool_ms +
    (pt.launch_ms ?? 0) +
    unprofiledModelMs(pt)
  );
}

export function AiTimeSeriesChart({ data, isLoading }: AiTimeSeriesChartProps) {
  const t = useExtracted();
  const [mode, setMode] = useState<ChartMode>("breakdown");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const points = data ?? [];
  const maxVal = Math.max(
    1,
    ...points.map(p => {
      if (mode === "breakdown") return breakdownTotalMs(p);
      if (mode === "tokens") return p.input_tokens + p.output_tokens;
      return Math.max(p.generations, p.traces);
    })
  );

  const hovered = hoveredIdx !== null ? points[hoveredIdx] : null;
  const hasPrefill = points.some(p => p.prefill_ms > 0);
  const hasDecode = points.some(p => p.decode_ms > 0);
  const hasOverhead = points.some(p => p.overhead_ms > 0);
  const hasGuardrails = points.some(p => p.guardrails_ms > 0);
  const hasTools = points.some(p => p.tool_ms > 0);
  const hasLaunch = points.some(p => (p.launch_ms ?? 0) > 0);
  const hasUnprofiled = points.some(p => unprofiledModelMs(p) > 0);

  return (
    <div className="rounded-lg border border-neutral-150 bg-white p-4 dark:border-neutral-850 dark:bg-neutral-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {mode === "breakdown"
              ? t("Time Spent Breakdown")
              : mode === "tokens"
                ? t("Token Volume")
                : t("Runs & LLM Turns")}
          </h3>
          {hovered && (
            <span className="text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
              {shortTimeLabel(hovered.time)} ·{" "}
              {mode === "breakdown"
                ? [
                    hovered.prefill_ms > 0 ? `Prefill ${formatDurationMs(hovered.prefill_ms)}` : null,
                    hovered.decode_ms > 0 ? `Decode ${formatDurationMs(hovered.decode_ms)}` : null,
                    hovered.overhead_ms > 0 ? `${t("Overhead")} ${formatDurationMs(hovered.overhead_ms)}` : null,
                    hovered.guardrails_ms > 0 ? `Guardrails ${formatDurationMs(hovered.guardrails_ms)}` : null,
                    hovered.tool_ms > 0 ? `${t("Tools")} ${formatDurationMs(hovered.tool_ms)}` : null,
                    unprofiledModelMs(hovered) > 0
                      ? `${t("Model (unprofiled)")} ${formatDurationMs(unprofiledModelMs(hovered))}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "0 ms"
                : mode === "tokens"
                  ? `${formatTokens(hovered.input_tokens)} in (${formatTokens(hovered.cache_read_tokens)} cached) · ${formatTokens(hovered.output_tokens)} out`
                  : `${hovered.traces} ${t("runs")} · ${hovered.generations} ${t("turns")} · ${hovered.errors} ${t("Errors").toLowerCase()}`}
            </span>
          )}
        </div>
        <div className="inline-flex rounded-md border border-neutral-200 bg-neutral-50 p-0.5 dark:border-neutral-800 dark:bg-neutral-950">
          {(
            [
              ["breakdown", t("Latency Split")],
              ["tokens", t("Tokens")],
              ["volume", t("Volume")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={cn(
                "rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                mode === id
                  ? "bg-white text-neutral-900 dark:bg-neutral-800 dark:text-neutral-50"
                  : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Skeleton className="h-48 w-full rounded" />
      ) : points.length === 0 ? (
        <div className="flex h-48 items-center justify-center text-xs text-neutral-500 dark:text-neutral-400">
          {t("No telemetry data in this period")}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="relative flex h-44 items-end gap-[2px] border-b border-neutral-200 pb-0.5 dark:border-neutral-800">
            {points.map((pt, idx) => {
              const unprofiled = unprofiledModelMs(pt);
              const launch = pt.launch_ms ?? 0;
              const total =
                mode === "breakdown"
                  ? breakdownTotalMs(pt)
                  : mode === "tokens"
                    ? pt.input_tokens + pt.output_tokens
                    : pt.generations;
              const pct = Math.max(total > 0 ? 2 : 0, (total / maxVal) * 100);

              return (
                <div
                  key={`${pt.time}-${idx}`}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="group relative flex h-full flex-1 flex-col justify-end"
                >
                  {total > 0 && (
                    <div
                      style={{ height: `${pct}%` }}
                      className={cn(
                        "flex w-full flex-col-reverse overflow-hidden rounded-t-[2px] transition-opacity",
                        hoveredIdx !== null && hoveredIdx !== idx && "opacity-55"
                      )}
                    >
                      {mode === "breakdown" ? (
                        <>
                          {pt.prefill_ms > 0 && (
                            <div style={{ flexGrow: pt.prefill_ms }} className="bg-sky-400" />
                          )}
                          {pt.decode_ms > 0 && (
                            <div style={{ flexGrow: pt.decode_ms }} className="bg-[#99aaff] dark:bg-[#b3bfff]" />
                          )}
                          {pt.overhead_ms > 0 && (
                            <div style={{ flexGrow: pt.overhead_ms }} className="bg-amber-500 dark:bg-amber-400" />
                          )}
                          {pt.guardrails_ms > 0 && (
                            <div style={{ flexGrow: pt.guardrails_ms }} className="bg-violet-500 dark:bg-violet-400" />
                          )}
                          {pt.tool_ms > 0 && (
                            <div style={{ flexGrow: pt.tool_ms }} className="bg-emerald-500 dark:bg-emerald-400" />
                          )}
                          {launch > 0 && (
                            <div style={{ flexGrow: launch }} className="bg-neutral-400 dark:bg-neutral-500" />
                          )}
                          {unprofiled > 0 && (
                            <div style={{ flexGrow: unprofiled }} className="bg-neutral-500/70 dark:bg-neutral-600" />
                          )}
                        </>
                      ) : mode === "tokens" ? (
                        <>
                          {pt.cache_read_tokens > 0 && (
                            <div style={{ flexGrow: pt.cache_read_tokens }} className="bg-emerald-500/70" />
                          )}
                          {Math.max(0, pt.input_tokens - pt.cache_read_tokens) > 0 && (
                            <div
                              style={{ flexGrow: Math.max(0, pt.input_tokens - pt.cache_read_tokens) }}
                              className="bg-sky-400"
                            />
                          )}
                          {pt.output_tokens > 0 && (
                            <div style={{ flexGrow: pt.output_tokens }} className="bg-[#99aaff] dark:bg-[#b3bfff]" />
                          )}
                        </>
                      ) : (
                        <>
                          {Math.max(0, pt.generations - pt.errors) > 0 && (
                            <div
                              style={{ flexGrow: Math.max(0, pt.generations - pt.errors) }}
                              className="bg-[#99aaff] dark:bg-[#b3bfff]"
                            />
                          )}
                          {pt.errors > 0 && <div style={{ flexGrow: pt.errors }} className="bg-red-500" />}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex justify-between text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400">
            <span>{shortTimeLabel(points[0]?.time ?? "")}</span>
            {points.length > 2 && <span>{shortTimeLabel(points[Math.floor(points.length / 2)]?.time ?? "")}</span>}
            <span>{shortTimeLabel(points[points.length - 1]?.time ?? "")}</span>
          </div>
          {mode === "breakdown" && (
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 pt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
              {hasPrefill && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px] bg-sky-400" />
                  {t("GPU Prefill")}
                </span>
              )}
              {hasDecode && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px] bg-[#99aaff] dark:bg-[#b3bfff]" />
                  {t("GPU Decode")}
                </span>
              )}
              {hasOverhead && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px] bg-amber-500 dark:bg-amber-400" />
                  {t("Wrapper / Overhead")}
                </span>
              )}
              {hasGuardrails && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px] bg-violet-500 dark:bg-violet-400" />
                  {t("Guardrails")}
                </span>
              )}
              {hasTools && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px] bg-emerald-500 dark:bg-emerald-400" />
                  {t("Tools")}
                </span>
              )}
              {hasLaunch && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px] bg-neutral-400 dark:bg-neutral-500" />
                  {t("Workspace Launch")}
                </span>
              )}
              {hasUnprofiled && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px] bg-neutral-500/70 dark:bg-neutral-600" />
                  {t("Model (unprofiled)")}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
