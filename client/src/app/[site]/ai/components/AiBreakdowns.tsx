"use client";

import { useExtracted } from "next-intl";
import type { AiModelRow, AiToolRow, AiUserRow } from "@/api/analytics/endpoints/ai";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatDurationMs, formatPercent, formatTokens, formatTokPerSec } from "../utils/formatters";

export function AiModelsTable({
  models,
  isLoading,
  onSelectModel,
}: {
  models: AiModelRow[];
  isLoading: boolean;
  onSelectModel?: (model: string) => void;
}) {
  const t = useExtracted();
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-150 bg-white dark:border-neutral-850 dark:bg-neutral-900">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-neutral-150 text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:border-neutral-850 dark:text-neutral-400">
            <th className="px-3.5 py-2">{t("Model")}</th>
            <th className="px-3 py-2 text-right">{t("Turns")}</th>
            <th className="px-3 py-2 text-right">{t("Avg / P95")}</th>
            <th className="px-3 py-2 text-right">{t("TTFT")}</th>
            <th className="px-3 py-2 text-right">{t("Prefill / Decode")}</th>
            <th className="px-3 py-2 text-right">{t("Overhead")}</th>
            <th className="px-3 py-2 text-right">{t("GPU Eff.")}</th>
            <th className="px-3 py-2 text-right">{t("Cache Hit")}</th>
            <th className="px-3 py-2 text-right">{t("Tokens")}</th>
            <th className="px-3.5 py-2 text-right">{t("Errors")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-150 dark:divide-neutral-850">
          {isLoading ? (
            Array.from({ length: 4 }).map((_, idx) => (
              <tr key={idx}>
                <td colSpan={10} className="px-3.5 py-2.5">
                  <Skeleton className="h-6 w-full rounded" />
                </td>
              </tr>
            ))
          ) : models.length === 0 ? (
            <tr>
              <td colSpan={10} className="px-4 py-8 text-center text-neutral-500 dark:text-neutral-400">
                {t("No model generations recorded in this period.")}
              </td>
            </tr>
          ) : (
            models.map(m => (
              <tr
                key={`${m.provider}:${m.model}`}
                onClick={() => onSelectModel?.(m.model)}
                className={cn(
                  "transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-850/70",
                  onSelectModel && "cursor-pointer"
                )}
              >
                <td className="px-3.5 py-2.5">
                  <div className="font-medium text-neutral-900 dark:text-neutral-100">{m.model}</div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{m.provider}</div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <div className="font-medium text-neutral-900 dark:text-neutral-100">{m.calls.toLocaleString()}</div>
                  <div className="text-[11px] text-neutral-500">{m.traces} {t("runs")}</div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <div>{formatDurationMs(m.avg_duration_ms)}</div>
                  <div className="text-[11px] text-neutral-500">{formatDurationMs(m.p95_duration_ms)}</div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatDurationMs(m.avg_ttft_ms)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <div>{formatTokPerSec(m.avg_prefill_tok_s)}</div>
                  <div className="text-[11px] text-neutral-500">{formatTokPerSec(m.avg_decode_tok_s)}</div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <div>{formatDurationMs(m.avg_overhead_ms)}</div>
                  {m.avg_guardrails_ms !== null && (
                    <div className="text-[11px] text-neutral-500">GR {formatDurationMs(m.avg_guardrails_ms)}</div>
                  )}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <span
                    className={cn(
                      "font-medium",
                      m.gpu_efficiency_pct === null
                        ? "text-neutral-400"
                        : m.gpu_efficiency_pct < 75
                          ? "text-amber-500 dark:text-amber-400"
                          : "text-emerald-600 dark:text-emerald-400"
                    )}
                  >
                    {formatPercent(m.gpu_efficiency_pct)}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <div>{formatPercent(m.cache_hit_rate)}</div>
                  {m.draft_accept_rate !== null && (
                    <div className="text-[11px] text-neutral-500">draft {formatPercent(m.draft_accept_rate)}</div>
                  )}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <div>{formatTokens(m.input_tokens + m.output_tokens)}</div>
                  <div className="text-[11px] text-neutral-500">
                    {formatTokens(m.input_tokens)} / {formatTokens(m.output_tokens)}
                  </div>
                </td>
                <td className="px-3.5 py-2.5 text-right tabular-nums">
                  <span className={cn(m.errors > 0 ? "font-medium text-red-500" : "text-neutral-500")}>
                    {m.errors > 0 ? `${m.errors} (${formatPercent(m.error_rate)})` : "0"}
                  </span>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function AiToolsTable({ tools, isLoading }: { tools: AiToolRow[]; isLoading: boolean }) {
  const t = useExtracted();
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-150 bg-white dark:border-neutral-850 dark:bg-neutral-900">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-neutral-150 text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:border-neutral-850 dark:text-neutral-400">
            <th className="px-3.5 py-2">{t("Tool")}</th>
            <th className="px-3 py-2 text-right">{t("Calls")}</th>
            <th className="px-3 py-2 text-right">{t("Total Time")}</th>
            <th className="px-3 py-2 text-right">{t("Avg")}</th>
            <th className="px-3 py-2 text-right">{t("P95")}</th>
            <th className="px-3 py-2 text-right">{t("Max")}</th>
            <th className="px-3.5 py-2 text-right">{t("Errors")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-150 dark:divide-neutral-850">
          {isLoading ? (
            Array.from({ length: 4 }).map((_, idx) => (
              <tr key={idx}>
                <td colSpan={7} className="px-3.5 py-2.5">
                  <Skeleton className="h-6 w-full rounded" />
                </td>
              </tr>
            ))
          ) : tools.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-4 py-8 text-center text-neutral-500 dark:text-neutral-400">
                {t("No tool calls recorded in this period.")}
              </td>
            </tr>
          ) : (
            tools.map(tool => (
              <tr key={tool.name} className="hover:bg-neutral-50 dark:hover:bg-neutral-850/70">
                <td className="px-3.5 py-2.5 font-mono font-medium text-neutral-900 dark:text-neutral-100">
                  {tool.name}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <div>{tool.calls.toLocaleString()}</div>
                  <div className="text-[11px] text-neutral-500">{tool.traces} {t("runs")}</div>
                </td>
                <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                  {formatDurationMs(tool.total_duration_ms)}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatDurationMs(tool.avg_duration_ms)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatDurationMs(tool.p95_duration_ms)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatDurationMs(tool.max_duration_ms)}</td>
                <td className="px-3.5 py-2.5 text-right tabular-nums">
                  <span className={cn(tool.errors > 0 ? "font-medium text-red-500" : "text-neutral-500")}>
                    {tool.errors > 0 ? `${tool.errors} (${formatPercent(tool.error_rate)})` : "0"}
                  </span>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function AiUsersTable({
  users,
  isLoading,
  onSelectUser,
}: {
  users: AiUserRow[];
  isLoading: boolean;
  onSelectUser?: (userId: string) => void;
}) {
  const t = useExtracted();
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-150 bg-white dark:border-neutral-850 dark:bg-neutral-900">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-neutral-150 text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:border-neutral-850 dark:text-neutral-400">
            <th className="px-3.5 py-2">{t("User")}</th>
            <th className="px-3 py-2 text-right">{t("Runs")}</th>
            <th className="px-3 py-2 text-right">{t("LLM Turns")}</th>
            <th className="px-3 py-2 text-right">{t("Tool Calls")}</th>
            <th className="px-3 py-2 text-right">{t("Total Tokens")}</th>
            <th className="px-3 py-2 text-right">{t("Cache Hit")}</th>
            <th className="px-3 py-2 text-right">{t("Model Time")}</th>
            <th className="px-3.5 py-2 text-right">{t("Errors")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-150 dark:divide-neutral-850">
          {isLoading ? (
            Array.from({ length: 4 }).map((_, idx) => (
              <tr key={idx}>
                <td colSpan={8} className="px-3.5 py-2.5">
                  <Skeleton className="h-6 w-full rounded" />
                </td>
              </tr>
            ))
          ) : users.length === 0 ? (
            <tr>
              <td colSpan={8} className="px-4 py-8 text-center text-neutral-500 dark:text-neutral-400">
                {t("No identified AI users in this period.")}
              </td>
            </tr>
          ) : (
            users.map(user => (
              <tr
                key={user.user_id}
                onClick={() => onSelectUser?.(user.user_id)}
                className={cn(
                  "transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-850/70",
                  onSelectUser && "cursor-pointer"
                )}
              >
                <td className="px-3.5 py-2.5 font-medium text-neutral-900 dark:text-neutral-100">{user.user_id}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{user.traces.toLocaleString()}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{user.generations.toLocaleString()}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{user.tool_calls.toLocaleString()}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatTokens(user.total_tokens)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatPercent(user.cache_hit_rate)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatDurationMs(user.total_generation_ms)}</td>
                <td className="px-3.5 py-2.5 text-right tabular-nums">
                  <span className={cn(user.errors > 0 ? "font-medium text-red-500" : "text-neutral-500")}>
                    {user.errors}
                  </span>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
