"use client";

import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Info,
  Layers,
  Shield,
  Terminal,
  User,
  Wrench,
} from "lucide-react";
import { useExtracted } from "next-intl";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { AiTraceDetail, AiTraceSpan } from "@/api/analytics/endpoints/ai";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  formatDurationMs,
  formatPercent,
  formatTimeOnlyMs,
  formatTokens,
  formatTokPerSec,
  parseUtcMs,
} from "../utils/formatters";
import { BreakdownBar } from "./BreakdownBar";

interface TraceWaterfallViewProps {
  detail: AiTraceDetail | undefined;
  isLoading: boolean;
  isError: boolean;
  onBack: () => void;
  getUserProfileHref?: (rybbitUserId: string) => string;
}

type SpanFilter = "all" | "generation" | "tool" | "error" | "slow";

interface TreeNode {
  span: AiTraceSpan;
  depth: number;
  startMs: number;
  endMs: number;
}

function buildSpanTree(spans: AiTraceSpan[]): TreeNode[] {
  const byId = new Map<string, AiTraceSpan>();
  const children = new Map<string, AiTraceSpan[]>();
  for (const s of spans) {
    byId.set(s.span_id, s);
  }
  const roots: AiTraceSpan[] = [];
  for (const s of spans) {
    if (s.parent_span_id && byId.has(s.parent_span_id)) {
      const list = children.get(s.parent_span_id) ?? [];
      list.push(s);
      children.set(s.parent_span_id, list);
    } else {
      roots.push(s);
    }
  }

  const out: TreeNode[] = [];
  const visit = (span: AiTraceSpan, depth: number) => {
    const startMs = parseUtcMs(span.start_time);
    const endMs = Math.max(startMs, parseUtcMs(span.end_time) || startMs + span.duration_ms);
    out.push({ span, depth, startMs, endMs });
    const kids = (children.get(span.span_id) ?? []).slice().sort((a, b) => parseUtcMs(a.start_time) - parseUtcMs(b.start_time));
    for (const kid of kids) visit(kid, Math.min(depth + 1, 6));
  };
  for (const r of roots.sort((a, b) => parseUtcMs(a.start_time) - parseUtcMs(b.start_time))) {
    visit(r, 0);
  }
  return out;
}

function formatJsonPretty(raw: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return raw;
    }
  }
  return raw;
}

function SpanIcon({ type }: { type: string }) {
  switch (type) {
    case "agent":
      return <Bot className="h-3.5 w-3.5 shrink-0 text-emerald-500" />;
    case "generation":
      return <Cpu className="h-3.5 w-3.5 shrink-0 text-[#99aaff] dark:text-[#b3bfff]" />;
    case "tool":
      return <Wrench className="h-3.5 w-3.5 shrink-0 text-emerald-500 dark:text-emerald-400" />;
    case "guardrails":
      return <Shield className="h-3.5 w-3.5 shrink-0 text-violet-500 dark:text-violet-400" />;
    default:
      return <Terminal className="h-3.5 w-3.5 shrink-0 text-neutral-400" />;
  }
}

export function TraceWaterfallView({ detail, isLoading, isError, onBack, getUserProfileHref }: TraceWaterfallViewProps) {
  const t = useExtracted();
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);
  const [filter, setFilter] = useState<SpanFilter>("all");
  const [copiedId, setCopiedId] = useState(false);

  const tree = useMemo(() => buildSpanTree(detail?.spans ?? []), [detail?.spans]);
  const filteredTree = useMemo(() => {
    return tree.filter(node => {
      if (filter === "all") return true;
      if (filter === "generation") return node.span.observation_type === "generation";
      if (filter === "tool") return node.span.observation_type === "tool";
      if (filter === "error") return node.span.status_code === "error";
      if (filter === "slow") return node.span.duration_ms >= 1000;
      return true;
    });
  }, [tree, filter]);

  const selectedSpan = useMemo(() => {
    if (!detail?.spans.length) return null;
    if (selectedSpanId) {
      const found = detail.spans.find(s => s.span_id === selectedSpanId);
      if (found) return found;
    }
    return detail.spans[0] ?? null;
  }, [detail?.spans, selectedSpanId]);

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-64 rounded" />
        <Skeleton className="h-28 w-full rounded" />
        <Skeleton className="h-96 w-full rounded" />
      </div>
    );
  }

  if (isError || !detail?.summary) {
    return (
      <div className="rounded-lg border border-neutral-150 bg-white p-8 text-center dark:border-neutral-850 dark:bg-neutral-900">
        <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">{t("Trace not found")}</p>
        <Button type="button" variant="outline" size="sm" onClick={onBack} className="mt-3">
          <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
          {t("Back to traces")}
        </Button>
      </div>
    );
  }

  const { summary } = detail;
  const { breakdown, tokens } = summary;
  const traceStartMs = summary.start_ms;
  const traceSpanMs = Math.max(1, summary.total_wall_ms, summary.end_ms - summary.start_ms);

  const copyTraceId = () => {
    void navigator.clipboard?.writeText(summary.trace_id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1500);
  };

  return (
    <div className="space-y-3">
      {/* Top header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-150 bg-white px-4 py-3 dark:border-neutral-850 dark:bg-neutral-900">
        <div className="flex min-w-0 items-center gap-3">
          <Button type="button" variant="outline" size="sm" onClick={onBack} className="h-8 px-2.5">
            <ArrowLeft className="h-3.5 w-3.5" />
          </Button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {summary.status_code === "error" ? (
                <AlertCircle className="h-4 w-4 text-red-500" />
              ) : summary.status_code === "warning" ? (
                <AlertTriangle className="h-4 w-4 text-amber-500" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              )}
              <h2 className="truncate text-base font-semibold text-neutral-900 dark:text-neutral-50">
                {summary.trace_name}
              </h2>
              <button
                type="button"
                onClick={copyTraceId}
                className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 font-mono text-[11px] text-neutral-600 hover:text-neutral-900 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-400 dark:hover:text-neutral-100 cursor-pointer"
              >
                {summary.trace_id.slice(0, 12)}
                {copiedId ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
              </button>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
              {summary.user_id &&
                (summary.rybbit_user_id && getUserProfileHref ? (
                  <Link
                    href={getUserProfileHref(summary.rybbit_user_id)}
                    prefetch={false}
                    className="inline-flex items-center gap-1 font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                  >
                    <User className="h-3 w-3" />
                    <span>{summary.user_display_name || summary.user_id}</span>
                    {summary.user_display_name && summary.user_display_name !== summary.user_id && (
                      <span className="font-normal text-neutral-500 dark:text-neutral-400">({summary.user_id})</span>
                    )}
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                ) : (
                  <span>{summary.user_display_name || summary.user_id}</span>
                ))}
              {summary.models.length > 0 && <span>{summary.models.join(", ")}</span>}
              <span>
                {formatTimeOnlyMs(summary.start_ms)} → {formatTimeOnlyMs(summary.end_ms)}
              </span>
              <span>
                {summary.turns} {t("turns")} · {summary.tool_calls} {t("tools")}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4 tabular-nums">
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wide text-neutral-500">{t("Wall Time")}</div>
            <div className="text-base font-semibold text-neutral-900 dark:text-neutral-50">
              {formatDurationMs(summary.total_wall_ms)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wide text-neutral-500">{t("Tokens")}</div>
            <div className="text-base font-semibold text-neutral-900 dark:text-neutral-50">
              {formatTokens(tokens.total_tokens)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wide text-neutral-500">{t("Cache Hit")}</div>
            <div className="text-base font-semibold text-emerald-600 dark:text-emerald-400">
              {formatPercent(tokens.cache_hit_rate)}
            </div>
          </div>
        </div>
      </div>

      {/* Automated Bottleneck Insights */}
      {summary.insights.length > 0 && (
        <div className="space-y-1.5">
          {summary.insights.map((insight, idx) => (
            <div
              key={`${insight.kind}-${idx}`}
              className={cn(
                "flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs",
                insight.severity === "error"
                  ? "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300"
                  : insight.severity === "warning"
                    ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : "border-neutral-200 bg-neutral-50 text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300"
              )}
            >
              {insight.severity === "error" ? (
                <AlertCircle className="h-4 w-4 shrink-0" />
              ) : insight.severity === "warning" ? (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              ) : (
                <Info className="h-4 w-4 shrink-0" />
              )}
              <span className="tabular-nums">{insight.detail}</span>
            </div>
          ))}
        </div>
      )}

      {/* Millisecond Breakdown Strip */}
      <div className="rounded-lg border border-neutral-150 bg-white p-4 dark:border-neutral-850 dark:bg-neutral-900">
        <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 tabular-nums">
          <div>
            <div className="text-[11px] uppercase tracking-wide text-neutral-500">{t("GPU Prefill")}</div>
            <div className="mt-0.5 text-sm font-semibold text-sky-500 dark:text-sky-400">
              {formatDurationMs(breakdown.prefill_ms)}
            </div>
            <div className="text-[11px] text-neutral-500">{formatTokPerSec(breakdown.avg_prefill_tok_s)}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wide text-neutral-500">{t("GPU Decode")}</div>
            <div className="mt-0.5 text-sm font-semibold text-indigo-500 dark:text-[#b3bfff]">
              {formatDurationMs(breakdown.decode_ms)}
            </div>
            <div className="text-[11px] text-neutral-500">
              {formatTokPerSec(breakdown.avg_decode_tok_s)}
              {tokens.draft_accept_rate !== null ? ` · draft ${formatPercent(tokens.draft_accept_rate)}` : ""}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wide text-neutral-500">{t("Wrapper / Overhead")}</div>
            <div
              className={cn(
                "mt-0.5 text-sm font-semibold",
                (breakdown.overhead_pct ?? 0) >= 20
                  ? "text-red-500"
                  : (breakdown.overhead_pct ?? 0) >= 12
                    ? "text-amber-500 dark:text-amber-400"
                    : "text-neutral-900 dark:text-neutral-100"
              )}
            >
              {formatDurationMs(breakdown.overhead_ms)}
            </div>
            <div className="text-[11px] text-neutral-500">
              {breakdown.avg_overhead_per_turn_ms !== null
                ? `~${formatDurationMs(breakdown.avg_overhead_per_turn_ms)}/turn`
                : "—"}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wide text-neutral-500">{t("Guardrails")}</div>
            <div className="mt-0.5 text-sm font-semibold text-violet-500 dark:text-violet-400">
              {formatDurationMs(breakdown.guardrails_ms)}
            </div>
            <div className="text-[11px] text-neutral-500">
              {breakdown.avg_ttft_ms !== null ? `TTFT ${formatDurationMs(breakdown.avg_ttft_ms)}` : "—"}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wide text-neutral-500">{t("Tools")}</div>
            <div className="mt-0.5 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
              {formatDurationMs(breakdown.tool_ms)}
            </div>
            <div className="text-[11px] text-neutral-500">
              {summary.tool_calls} {t("calls")}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wide text-neutral-500">{t("Launch / Gap")}</div>
            <div className="mt-0.5 text-sm font-semibold text-neutral-700 dark:text-neutral-300">
              {formatDurationMs(breakdown.launch_ms + breakdown.agent_gap_ms)}
            </div>
            <div className="text-[11px] text-neutral-500">
              {breakdown.gpu_efficiency_pct !== null ? `GPU eff. ${formatPercent(breakdown.gpu_efficiency_pct)}` : "—"}
            </div>
          </div>
        </div>

        <BreakdownBar
          prefill_ms={breakdown.prefill_ms}
          decode_ms={breakdown.decode_ms}
          overhead_ms={breakdown.overhead_ms}
          guardrails_ms={breakdown.guardrails_ms}
          tool_ms={breakdown.tool_ms}
          launch_ms={breakdown.launch_ms}
          generation_ms={breakdown.generation_wall_ms}
          heightClass="h-2.5"
          showLegend
        />
      </div>

      {/* Main Split: Waterfall Timeline + Span Inspector */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        {/* Waterfall Timeline */}
        <div className="lg:col-span-7 overflow-hidden rounded-lg border border-neutral-150 bg-white dark:border-neutral-850 dark:bg-neutral-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-150 px-3.5 py-2 dark:border-neutral-850">
            <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
              {t("Execution Waterfall")} ({filteredTree.length}/{tree.length})
            </span>
            <div className="inline-flex rounded-md border border-neutral-200 bg-neutral-50 p-0.5 dark:border-neutral-800 dark:bg-neutral-950">
              {(
                [
                  ["all", t("All")],
                  ["generation", t("LLM")],
                  ["tool", t("Tools")],
                  ["slow", "≥1s"],
                  ["error", t("Errors")],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={cn(
                    "rounded px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                    filter === id
                      ? "bg-white text-neutral-900 dark:bg-neutral-800 dark:text-neutral-50"
                      : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Time ruler */}
          <div className="grid grid-cols-12 border-b border-neutral-150 bg-neutral-50 px-3 py-1 text-[10px] tabular-nums text-neutral-500 dark:border-neutral-850 dark:bg-neutral-950">
            <div className="col-span-5">{t("Span")}</div>
            <div className="col-span-7 flex justify-between">
              <span>0 ms</span>
              <span>{formatDurationMs(traceSpanMs * 0.25)}</span>
              <span>{formatDurationMs(traceSpanMs * 0.5)}</span>
              <span>{formatDurationMs(traceSpanMs * 0.75)}</span>
              <span>{formatDurationMs(traceSpanMs)}</span>
            </div>
          </div>

          <div className="max-h-[620px] divide-y divide-neutral-100 overflow-y-auto dark:divide-neutral-850">
            {filteredTree.map(({ span, depth, startMs }) => {
              const offsetPct = Math.max(0, Math.min(99, ((startMs - traceStartMs) / traceSpanMs) * 100));
              const widthPct = Math.max(0.8, Math.min(100 - offsetPct, (span.duration_ms / traceSpanMs) * 100));
              const selected = selectedSpan?.span_id === span.span_id;
              const isGen = span.observation_type === "generation";
              const hasSubTimings = isGen && (span.prefill_ms !== null || span.decode_ms !== null);
              const barTotal = Math.max(
                span.duration_ms,
                (span.guardrails_ms ?? 0) + (span.overhead_ms ?? 0) + (span.prefill_ms ?? 0) + (span.decode_ms ?? 0)
              );

              return (
                <button
                  key={span.span_id}
                  type="button"
                  onClick={() => setSelectedSpanId(span.span_id)}
                  className={cn(
                    "grid w-full grid-cols-12 items-center px-3 py-1.5 text-left text-xs transition-colors cursor-pointer",
                    selected
                      ? "bg-emerald-500/10 dark:bg-emerald-500/15"
                      : "hover:bg-neutral-50 dark:hover:bg-neutral-850/60"
                  )}
                >
                  <div
                    className="col-span-5 flex min-w-0 items-center gap-1.5 pr-2"
                    style={{ paddingLeft: `${depth * 12}px` }}
                  >
                    <SpanIcon type={span.observation_type} />
                    <span
                      className={cn(
                        "truncate",
                        span.status_code === "error"
                          ? "font-medium text-red-500"
                          : "text-neutral-800 dark:text-neutral-200"
                      )}
                    >
                      {span.name}
                    </span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-neutral-500">
                      {formatDurationMs(span.duration_ms)}
                    </span>
                  </div>

                  <div className="col-span-7 relative h-4 rounded-sm bg-neutral-100/70 dark:bg-neutral-950/80">
                    <div
                      style={{ left: `${offsetPct}%`, width: `${widthPct}%` }}
                      className="absolute top-0.5 bottom-0.5 flex overflow-hidden rounded-[2px]"
                      title={`${span.name} — ${formatDurationMs(span.duration_ms)}`}
                    >
                      {span.status_code === "error" ? (
                        <div className="h-full w-full bg-red-500" />
                      ) : hasSubTimings && barTotal > 0 ? (
                        <>
                          {(span.guardrails_ms ?? 0) > 0 && (
                            <div
                              style={{ width: `${((span.guardrails_ms ?? 0) / barTotal) * 100}%` }}
                              className="h-full bg-violet-500 dark:bg-violet-400"
                            />
                          )}
                          {(span.overhead_ms ?? 0) > 0 && (
                            <div
                              style={{ width: `${((span.overhead_ms ?? 0) / barTotal) * 100}%` }}
                              className="h-full bg-amber-500 dark:bg-amber-400"
                            />
                          )}
                          {(span.prefill_ms ?? 0) > 0 && (
                            <div
                              style={{ width: `${((span.prefill_ms ?? 0) / barTotal) * 100}%` }}
                              className="h-full bg-sky-400"
                            />
                          )}
                          {(span.decode_ms ?? 0) > 0 && (
                            <div
                              style={{ width: `${((span.decode_ms ?? 0) / barTotal) * 100}%` }}
                              className="h-full bg-[#99aaff] dark:bg-[#b3bfff]"
                            />
                          )}
                        </>
                      ) : (
                        <div
                          className={cn(
                            "h-full w-full",
                            span.observation_type === "generation"
                              ? "bg-[#99aaff] dark:bg-[#b3bfff]"
                              : span.observation_type === "tool"
                                ? "bg-emerald-500 dark:bg-emerald-400"
                                : span.observation_type === "agent"
                                  ? "bg-neutral-400/60 dark:bg-neutral-600"
                                  : "bg-neutral-400 dark:bg-neutral-500"
                          )}
                        />
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Span Inspector */}
        <div className="lg:col-span-5 rounded-lg border border-neutral-150 bg-white dark:border-neutral-850 dark:bg-neutral-900">
          {selectedSpan ? (
            <div className="flex h-full max-h-[680px] flex-col">
              <div className="border-b border-neutral-150 px-4 py-3 dark:border-neutral-850">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <SpanIcon type={selectedSpan.observation_type} />
                    <h3 className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                      {selectedSpan.name}
                    </h3>
                  </div>
                  <span className="shrink-0 rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                    {selectedSpan.observation_type}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-neutral-500">
                  <span>{formatTimeOnlyMs(parseUtcMs(selectedSpan.start_time))}</span>
                  <span>→</span>
                  <span>{formatTimeOnlyMs(parseUtcMs(selectedSpan.end_time))}</span>
                  <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                    {formatDurationMs(selectedSpan.duration_ms)}
                  </span>
                </div>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
                {selectedSpan.status_code === "error" && (
                  <div className="rounded border border-red-500/30 bg-red-500/10 p-2.5 text-red-600 dark:text-red-300">
                    <div className="font-semibold">{t("Error")}</div>
                    <div className="mt-0.5 break-words">{selectedSpan.status_message || t("Span failed")}</div>
                  </div>
                )}

                {/* Detailed timings for generations */}
                {selectedSpan.observation_type === "generation" && (
                  <div className="rounded border border-neutral-150 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-950">
                    <div className="mb-2 flex items-center justify-between text-[11px] font-medium uppercase tracking-wide text-neutral-500">
                      <span>{t("Timing Breakdown")}</span>
                      {selectedSpan.model && <span className="font-mono normal-case">{selectedSpan.model}</span>}
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 tabular-nums">
                      <div className="flex justify-between">
                        <span className="text-neutral-500">TTFT</span>
                        <span>{formatDurationMs(selectedSpan.ttft_ms)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-neutral-500">{t("Guardrails")}</span>
                        <span className="text-violet-500 dark:text-violet-400">
                          {formatDurationMs(selectedSpan.guardrails_ms)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-neutral-500">{t("GPU Prefill")}</span>
                        <span className="text-sky-500 dark:text-sky-400">
                          {formatDurationMs(selectedSpan.prefill_ms)}
                          {selectedSpan.prefill_tok_s ? ` (${formatTokPerSec(selectedSpan.prefill_tok_s)})` : ""}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-neutral-500">{t("GPU Decode")}</span>
                        <span className="text-indigo-500 dark:text-[#b3bfff]">
                          {formatDurationMs(selectedSpan.decode_ms)}
                          {selectedSpan.decode_tok_s ? ` (${formatTokPerSec(selectedSpan.decode_tok_s)})` : ""}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-neutral-500">{t("Overhead")}</span>
                        <span className="text-amber-500 dark:text-amber-400">
                          {formatDurationMs(selectedSpan.overhead_ms)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-neutral-500">{t("Attempts / HTTP")}</span>
                        <span>
                          {selectedSpan.attempts} / {selectedSpan.http_status ?? "—"}
                        </span>
                      </div>
                    </div>

                    <div className="mt-2.5 border-t border-neutral-200 pt-2 dark:border-neutral-800">
                      <div className="mb-1 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
                        <Layers className="h-3 w-3" />
                        {t("Tokens")}
                      </div>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                        <div className="flex justify-between">
                          <span className="text-neutral-500">{t("Input")}</span>
                          <span>{selectedSpan.input_tokens.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">{t("Cached")}</span>
                          <span className="text-emerald-600 dark:text-emerald-400">
                            {selectedSpan.cache_read_tokens.toLocaleString()}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">{t("Output")}</span>
                          <span>{selectedSpan.output_tokens.toLocaleString()}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-neutral-500">{t("Reasoning")}</span>
                          <span>{selectedSpan.reasoning_tokens.toLocaleString()}</span>
                        </div>
                        {selectedSpan.draft_tokens > 0 && (
                          <div className="col-span-2 flex justify-between">
                            <span className="text-neutral-500">{t("Speculative Drafts")}</span>
                            <span>
                              {selectedSpan.draft_accepted_tokens}/{selectedSpan.draft_tokens} (
                              {formatPercent((selectedSpan.draft_accepted_tokens / selectedSpan.draft_tokens) * 100)})
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {selectedSpan.input && (
                  <div>
                    <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
                      {t("Input")}
                    </div>
                    <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded border border-neutral-150 bg-neutral-50 p-2.5 font-mono text-[11px] text-neutral-800 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-200">
                      {formatJsonPretty(selectedSpan.input)}
                    </pre>
                  </div>
                )}

                {selectedSpan.output && (
                  <div>
                    <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
                      {t("Output")}
                    </div>
                    <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded border border-neutral-150 bg-neutral-50 p-2.5 font-mono text-[11px] text-neutral-800 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-200">
                      {formatJsonPretty(selectedSpan.output)}
                    </pre>
                  </div>
                )}

                {Object.keys(selectedSpan.metadata ?? {}).length > 0 && (
                  <div>
                    <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
                      {t("Metadata")}
                    </div>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-neutral-150 bg-neutral-50 p-2.5 font-mono text-[11px] text-neutral-700 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300">
                      {JSON.stringify(selectedSpan.metadata, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex h-64 items-center justify-center text-xs text-neutral-500">
              {t("Select a span to inspect details")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
