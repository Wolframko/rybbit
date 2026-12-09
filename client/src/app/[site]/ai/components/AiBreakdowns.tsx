"use client";

import { ArrowUpRight } from "lucide-react";
import { useExtracted } from "next-intl";
import Link from "next/link";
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
  onSelectModel?: (model: string, provider: string) => void;
}) {
  const t = useExtracted();
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-150 bg-white dark:border-neutral-850 dark:bg-neutral-900">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-neutral-150 text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:border-neutral-850 dark:text-neutral-400">
            <th className="px-3.5 py-2 whitespace-nowrap">{t("Model")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("Turns")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("Avg / P95")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("TTFT")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("Prefill / Decode")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("Overhead")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("GPU Eff.")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("Cache Hit")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("Tokens")}</th>
            <th className="px-3.5 py-2 text-right whitespace-nowrap">{t("Errors")}</th>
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
                onClick={() => onSelectModel?.(m.model, m.provider)}
                className={cn(
                  "transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-850/70",
                  onSelectModel && "cursor-pointer"
                )}
              >
                <td className="px-3.5 py-2.5">
                  <div className="font-medium text-neutral-900 dark:text-neutral-100">{m.model}</div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{m.provider}</div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                  <div className="font-medium text-neutral-900 dark:text-neutral-100">{m.calls.toLocaleString()}</div>
                  <div className="text-[11px] text-neutral-500">
                    {m.traces} {t("runs")}
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                  <div>{formatDurationMs(m.avg_duration_ms)}</div>
                  <div className="text-[11px] text-neutral-500">{formatDurationMs(m.p95_duration_ms)}</div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                  {formatDurationMs(m.avg_ttft_ms)}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                  <div>{formatTokPerSec(m.avg_prefill_tok_s)}</div>
                  <div className="text-[11px] text-neutral-500">{formatTokPerSec(m.avg_decode_tok_s)}</div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                  <div>{formatDurationMs(m.avg_overhead_ms)}</div>
                  {m.avg_guardrails_ms !== null && (
                    <div className="text-[11px] text-neutral-500">GR {formatDurationMs(m.avg_guardrails_ms)}</div>
                  )}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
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
                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                  <div>{formatPercent(m.cache_hit_rate)}</div>
                  {m.draft_accept_rate !== null && (
                    <div className="text-[11px] text-neutral-500">draft {formatPercent(m.draft_accept_rate)}</div>
                  )}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                  <div>{formatTokens(m.input_tokens + m.output_tokens)}</div>
                  <div className="text-[11px] text-neutral-500">
                    {formatTokens(m.input_tokens)} / {formatTokens(m.output_tokens)}
                  </div>
                </td>
                <td className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap">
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

export function AiToolsTable({
  tools,
  isLoading,
  compact = false,
}: {
  tools: AiToolRow[];
  isLoading: boolean;
  compact?: boolean;
}) {
  const t = useExtracted();
  const colCount = compact ? 5 : 7;
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-150 bg-white dark:border-neutral-850 dark:bg-neutral-900">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-neutral-150 text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:border-neutral-850 dark:text-neutral-400">
            <th className="px-3.5 py-2">{t("Tool")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("Calls")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("Total Time")}</th>
            {compact ? (
              <th className="px-3 py-2 text-right whitespace-nowrap">{t("Avg / P95")}</th>
            ) : (
              <>
                <th className="px-3 py-2 text-right whitespace-nowrap">{t("Avg")}</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">{t("P95")}</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">{t("Max")}</th>
              </>
            )}
            <th className="px-3.5 py-2 text-right whitespace-nowrap">{t("Errors")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-150 dark:divide-neutral-850">
          {isLoading ? (
            Array.from({ length: 4 }).map((_, idx) => (
              <tr key={idx}>
                <td colSpan={colCount} className="px-3.5 py-2.5">
                  <Skeleton className="h-6 w-full rounded" />
                </td>
              </tr>
            ))
          ) : tools.length === 0 ? (
            <tr>
              <td colSpan={colCount} className="px-4 py-8 text-center text-neutral-500 dark:text-neutral-400">
                {t("No tool calls recorded in this period.")}
              </td>
            </tr>
          ) : (
            tools.map(tool => (
              <tr key={tool.name} className="hover:bg-neutral-50 dark:hover:bg-neutral-850/70">
                <td className="px-3.5 py-2.5 max-w-[240px] truncate font-mono font-medium text-neutral-900 dark:text-neutral-100" title={tool.name}>
                  {tool.name}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                  <div>{tool.calls.toLocaleString()}</div>
                  <div className="text-[11px] text-neutral-500">
                    {tool.traces} {t("runs")}
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right font-medium tabular-nums whitespace-nowrap">
                  {formatDurationMs(tool.total_duration_ms)}
                </td>
                {compact ? (
                  <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                    <div>{formatDurationMs(tool.avg_duration_ms)}</div>
                    <div className="text-[11px] text-neutral-500">{formatDurationMs(tool.p95_duration_ms)}</div>
                  </td>
                ) : (
                  <>
                    <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                      {formatDurationMs(tool.avg_duration_ms)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                      {formatDurationMs(tool.p95_duration_ms)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                      {formatDurationMs(tool.max_duration_ms)}
                    </td>
                  </>
                )}
                <td className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap">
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
  compact = false,
  onSelectUser,
  getUserProfileHref,
}: {
  users: AiUserRow[];
  isLoading: boolean;
  compact?: boolean;
  onSelectUser?: (userId: string) => void;
  getUserProfileHref?: (rybbitUserId: string) => string;
}) {
  const t = useExtracted();
  const colCount = compact ? 5 : 8;
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-150 bg-white dark:border-neutral-850 dark:bg-neutral-900">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-neutral-150 text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:border-neutral-850 dark:text-neutral-400">
            <th className="px-3.5 py-2">{t("User")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("Runs")}</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("LLM Turns")}</th>
            {!compact && <th className="px-3 py-2 text-right whitespace-nowrap">{t("Tool Calls")}</th>}
            <th className="px-3 py-2 text-right whitespace-nowrap">{t("Total Tokens")}</th>
            {!compact && <th className="px-3 py-2 text-right whitespace-nowrap">{t("Cache Hit")}</th>}
            <th className="px-3.5 py-2 text-right whitespace-nowrap">{t("Model Time")}</th>
            {!compact && <th className="px-3.5 py-2 text-right whitespace-nowrap">{t("Errors")}</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-150 dark:divide-neutral-850">
          {isLoading ? (
            Array.from({ length: 4 }).map((_, idx) => (
              <tr key={idx}>
                <td colSpan={colCount} className="px-3.5 py-2.5">
                  <Skeleton className="h-6 w-full rounded" />
                </td>
              </tr>
            ))
          ) : users.length === 0 ? (
            <tr>
              <td colSpan={colCount} className="px-4 py-8 text-center text-neutral-500 dark:text-neutral-400">
                {t("No identified AI users in this period.")}
              </td>
            </tr>
          ) : (
            users.map(user => {
              const profileHref =
                user.rybbit_user_id && getUserProfileHref ? getUserProfileHref(user.rybbit_user_id) : null;
              const primaryLabel = user.user_display_name || user.user_id;
              const showSubId = Boolean(user.user_display_name && user.user_display_name !== user.user_id);

              return (
                <tr
                  key={user.user_id}
                  onClick={() => onSelectUser?.(user.rybbit_user_id || user.user_id)}
                  className={cn(
                    "transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-850/70",
                    onSelectUser && "cursor-pointer"
                  )}
                >
                  <td className="px-3.5 py-2.5 max-w-[240px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="truncate font-medium text-neutral-900 dark:text-neutral-100">
                        {primaryLabel}
                      </span>
                      {profileHref && (
                        <Link
                          href={profileHref}
                          prefetch={false}
                          onClick={e => e.stopPropagation()}
                          title={t("Open user profile")}
                          className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-medium text-emerald-600 hover:bg-emerald-500/10 hover:text-emerald-500 dark:text-emerald-400"
                        >
                          <span>{t("Profile")}</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                      )}
                    </div>
                    {showSubId && (
                      <div className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">{user.user_id}</div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                    {user.traces.toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                    {user.generations.toLocaleString()}
                  </td>
                  {!compact && (
                    <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                      {user.tool_calls.toLocaleString()}
                    </td>
                  )}
                  <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                    <div>{formatTokens(user.total_tokens)}</div>
                    {compact && (
                      <div className="text-[11px] text-neutral-500">{formatPercent(user.cache_hit_rate)}</div>
                    )}
                  </td>
                  {!compact && (
                    <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                      {formatPercent(user.cache_hit_rate)}
                    </td>
                  )}
                  <td className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap">
                    {formatDurationMs(user.total_generation_ms)}
                  </td>
                  {!compact && (
                    <td className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap">
                      <span className={cn(user.errors > 0 ? "font-medium text-red-500" : "text-neutral-500")}>
                        {user.errors}
                      </span>
                    </td>
                  )}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
