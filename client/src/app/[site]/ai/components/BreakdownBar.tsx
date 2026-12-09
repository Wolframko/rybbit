"use client";

import { useExtracted } from "next-intl";
import { cn } from "@/lib/utils";
import { buildTimingSegments, formatDurationMs, type TimingSegment } from "../utils/formatters";

interface BreakdownBarProps {
  prefill_ms?: number | null;
  decode_ms?: number | null;
  overhead_ms?: number | null;
  guardrails_ms?: number | null;
  tool_ms?: number | null;
  launch_ms?: number | null;
  generation_ms?: number | null;
  heightClass?: string;
  showLegend?: boolean;
  className?: string;
}

export function BreakdownBar({
  prefill_ms,
  decode_ms,
  overhead_ms,
  guardrails_ms,
  tool_ms,
  launch_ms,
  generation_ms,
  heightClass = "h-2",
  showLegend = false,
  className,
}: BreakdownBarProps) {
  const t = useExtracted();
  const segments = buildTimingSegments({
    prefill_ms,
    decode_ms,
    overhead_ms,
    guardrails_ms,
    tool_ms,
    launch_ms,
    generation_ms,
  });
  const total = segments.reduce((sum, s) => sum + s.ms, 0);

  const labelFor = (key: TimingSegment["key"]) => {
    switch (key) {
      case "prefill":
        return t("GPU Prefill");
      case "decode":
        return t("GPU Decode");
      case "overhead":
        return t("Wrapper / Overhead");
      case "guardrails":
        return t("Guardrails");
      case "tools":
        return t("Tools");
      case "launch":
        return t("Workspace Launch");
      case "unprofiled":
        return t("Model (unprofiled)");
    }
  };

  if (total <= 0) {
    return (
      <div
        className={cn(
          "w-full overflow-hidden rounded-sm bg-neutral-150 dark:bg-neutral-800",
          heightClass,
          className
        )}
      />
    );
  }

  return (
    <div className={cn("w-full", className)}>
      <div
        className={cn(
          "flex w-full overflow-hidden rounded-sm bg-neutral-150 dark:bg-neutral-800 gap-px",
          heightClass
        )}
      >
        {segments.map(seg => {
          const pct = (seg.ms / total) * 100;
          return (
            <div
              key={seg.key}
              style={{ width: `${Math.max(pct, 0.8)}%` }}
              title={`${labelFor(seg.key)}: ${formatDurationMs(seg.ms)} (${pct.toFixed(1)}%)`}
              className={cn("h-full transition-opacity hover:opacity-85", seg.colorClass)}
            />
          );
        })}
      </div>
      {showLegend && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
          {segments.map(seg => {
            const pct = (seg.ms / total) * 100;
            return (
              <div key={seg.key} className="flex items-center gap-1.5 tabular-nums">
                <span className="h-2 w-2 rounded-[2px] shrink-0" style={{ backgroundColor: seg.dotColor }} />
                <span className="text-neutral-600 dark:text-neutral-400">{labelFor(seg.key)}</span>
                <span className="font-medium text-neutral-900 dark:text-neutral-100">{formatDurationMs(seg.ms)}</span>
                <span className="text-neutral-500 dark:text-neutral-500">({pct.toFixed(1)}%)</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
