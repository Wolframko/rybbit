"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  EyeOff,
  GitMerge,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Search,
  Terminal,
  X,
} from "lucide-react";
import { useExtracted } from "next-intl";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  mergeErrorIssues,
  rotateSentryDsn,
  updateErrorIssue,
  type ErrorIssue,
} from "@/api/analytics/endpoints/issues";
import {
  useIssuesList,
  useIssuesOverview,
  useSiteSentryDsn,
} from "@/api/analytics/hooks/errors/useIssues";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getSiteRouteContext } from "@/lib/siteRoute";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

function formatRelative(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

export function IssuesWorkbench({
  initialRelease,
  onClearRelease,
}: {
  initialRelease?: string;
  onClearRelease?: () => void;
}) {
  const t = useExtracted();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const site = useStore(s => s.site);
  const { siteId, privateKey } = getSiteRouteContext(pathname);

  const [status, setStatus] = useState<string>(() => searchParams.get("status") ?? "open");
  const [level, setLevel] = useState<string>("");
  const [service, setService] = useState<string>("");
  const [environment, setEnvironment] = useState<string>("");
  const [release, setRelease] = useState<string>(() => initialRelease ?? searchParams.get("release") ?? "");
  const [userId, setUserId] = useState<string>(() => searchParams.get("user_id") ?? "");
  const [search, setSearch] = useState<string>("");
  const [sortBy, setSortBy] = useState<string>("last_seen");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [showDsn, setShowDsn] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const activeRelease = initialRelease || release;

  const filters = {
    status,
    level: level || undefined,
    service: service || undefined,
    environment: environment || undefined,
    release: activeRelease || undefined,
    user_id: userId || undefined,
    search: search.trim() || undefined,
    sort_by: sortBy,
    page,
    limit: 25,
  };

  const overview = useIssuesOverview({
    level: level || undefined,
    service: service || undefined,
    environment: environment || undefined,
    release: activeRelease || undefined,
    user_id: userId || undefined,
  });
  const list = useIssuesList(filters);
  const dsnQuery = useSiteSentryDsn(showDsn);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["issues-list"] });
    void queryClient.invalidateQueries({ queryKey: ["issues-overview"] });
  };

  const changeStatus = async (issue: ErrorIssue, nextStatus: "resolved" | "ignored" | "unresolved") => {
    if (!site) return;
    setBusyId(issue.id);
    try {
      await updateErrorIssue(site, issue.id, { status: nextStatus });
      invalidate();
    } finally {
      setBusyId(null);
    }
  };

  const handleMerge = async () => {
    if (!site || selected.length < 2) return;
    setBusyId("merge");
    try {
      const [primary, ...rest] = selected;
      await mergeErrorIssues(site, primary, rest);
      setSelected([]);
      invalidate();
    } finally {
      setBusyId(null);
    }
  };

  const handleRotateDsn = async () => {
    if (!site) return;
    await rotateSentryDsn(site);
    void queryClient.invalidateQueries({ queryKey: ["site-sentry-dsn"] });
  };

  const copyDsn = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const issueHref = (id: string) => {
    const base = privateKey ? `/${siteId}/${privateKey}/errors` : `/${siteId}/errors`;
    return `${base}/${encodeURIComponent(id)}`;
  };

  const issues = list.data?.data ?? [];
  const totalCount = list.data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / 25));
  const series = overview.data?.time_series ?? [];
  const maxEvents = Math.max(1, ...series.map(p => p.events));

  return (
    <div className="space-y-3">
      {/* Overview KPI strip */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-neutral-200 bg-neutral-200 dark:border-neutral-800 dark:bg-neutral-800 sm:grid-cols-4">
        <div className="bg-white px-4 py-3 dark:bg-neutral-900">
          <div className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("Open Issues")}</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
            {overview.isLoading ? "—" : (overview.data?.unresolved_issues ?? 0).toLocaleString()}
          </div>
          <div className="text-xs text-amber-600 dark:text-amber-400">
            {overview.data?.regressed_issues
              ? t("{count} regressed", { count: String(overview.data.regressed_issues) })
              : t("No regressions")}
          </div>
        </div>
        <div className="bg-white px-4 py-3 dark:bg-neutral-900">
          <div className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("Error Events")}</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
            {overview.isLoading ? "—" : (overview.data?.total_events ?? 0).toLocaleString()}
          </div>
          <div className="text-xs text-neutral-500">
            {t("{count} active groups", { count: String(overview.data?.active_issues ?? 0) })}
          </div>
        </div>
        <div className="bg-white px-4 py-3 dark:bg-neutral-900">
          <div className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("Affected Users")}</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
            {overview.isLoading ? "—" : (overview.data?.affected_users ?? 0).toLocaleString()}
          </div>
          <div className="text-xs text-neutral-500">
            {t("{fatal} fatal · {warn} warn", {
              fatal: String(overview.data?.fatal_events ?? 0),
              warn: String(overview.data?.warning_events ?? 0),
            })}
          </div>
        </div>
        <div className="bg-white px-4 py-3 dark:bg-neutral-900 flex flex-col justify-between">
          <div className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("Sentry Ingest")}</div>
          <Button
            variant="outline"
            size="sm"
            className="mt-2 w-full justify-center gap-1.5 text-xs"
            onClick={() => setShowDsn(v => !v)}
          >
            <KeyRound className="h-3.5 w-3.5" />
            {showDsn ? t("Hide DSN & Setup") : t("DSN & SDK Setup")}
          </Button>
        </div>
      </div>

      {/* Collapsible Sentry DSN & SDK Setup */}
      {showDsn && (
        <Card className="p-4 space-y-3 border-neutral-200 dark:border-neutral-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Terminal className="h-4 w-4 text-emerald-500" />
              {t("Sentry-Compatible DSN (Drop-in Replacement)")}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void handleRotateDsn()}>
                <RefreshCw className="h-3.5 w-3.5 mr-1" />
                {t("Rotate Key")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setShowDsn(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {dsnQuery.isLoading ? (
            <Skeleton className="h-10 w-full" />
          ) : dsnQuery.data ? (
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 font-mono dark:border-neutral-800 dark:bg-neutral-950">
                <span className="flex-1 truncate select-all">{dsnQuery.data.dsn}</span>
                <Button variant="ghost" size="sm" onClick={() => void copyDsn(dsnQuery.data!.dsn)}>
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                </Button>
              </div>
              <p className="text-neutral-500">
                {t(
                  "Works out-of-the-box with @sentry/node, @sentry/browser, sentry-ruby, sentry-go, and sentry-sdk. Set SENTRY_DSN to the URL above — no SDK code changes needed."
                )}
              </p>
              <pre className="overflow-x-auto rounded-md bg-neutral-950 p-3 text-[11px] text-neutral-200">
{`# .env (Node / Octopus / Rails / Go / Python)
SENTRY_DSN=${dsnQuery.data.dsn}

# Upload a frontend source map in CI:
curl -X POST "${dsnQuery.data.envelope_url.replace(/\/api\/\d+\/envelope\/$/, "")}/api/sites/${dsnQuery.data.site_id}/releases/<RELEASE>/sourcemaps" \\
  -H "Authorization: Bearer <RYBBIT_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '{"url_prefix":"assets/index-HASH.js","map":'"$(cat dist/assets/index-HASH.js.map)"'}'`}
              </pre>
            </div>
          ) : null}
        </Card>
      )}

      {/* Time series bar sparkline */}
      {series.length > 0 && (
        <Card className="p-3 border-neutral-200 dark:border-neutral-800">
          <div className="mb-2 flex items-center justify-between text-xs text-neutral-500">
            <span>{t("Error volume over time")}</span>
            <span className="tabular-nums">{t("{count} buckets", { count: String(series.length) })}</span>
          </div>
          <div className="flex h-16 items-end gap-0.5">
            {series.map(point => {
              const pct = Math.max(4, Math.round((point.events / maxEvents) * 100));
              return (
                <div
                  key={point.time}
                  title={`${point.time}: ${point.events} events (${point.issues} issues)`}
                  className="flex-1 rounded-t bg-rose-500/80 transition-colors hover:bg-rose-500"
                  style={{ height: `${pct}%` }}
                />
              );
            })}
          </div>
        </Card>
      )}

      {/* Filters bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-neutral-200 bg-neutral-50 p-0.5 text-xs dark:border-neutral-800 dark:bg-neutral-900">
          {[
            { id: "open", label: t("Open") },
            { id: "regressed", label: t("Regressed") },
            { id: "resolved", label: t("Resolved") },
            { id: "ignored", label: t("Ignored") },
            { id: "all", label: t("All") },
          ].map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setStatus(item.id);
                setPage(1);
              }}
              className={cn(
                "rounded px-2.5 py-1 font-medium transition-colors",
                status === item.id
                  ? "bg-white text-neutral-900 shadow-xs dark:bg-neutral-800 dark:text-neutral-100"
                  : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[180px]">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-neutral-400" />
          <input
            type="text"
            value={search}
            onChange={e => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={t("Search ERR-id, message, route, service...")}
            className="w-full rounded-md border border-neutral-200 bg-white py-1.5 pl-8 pr-3 text-xs outline-none focus:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-900"
          />
        </div>

        <select
          value={service}
          onChange={e => {
            setService(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-neutral-200 bg-white px-2 py-1.5 text-xs dark:border-neutral-800 dark:bg-neutral-900"
        >
          <option value="">{t("All services")}</option>
          {(overview.data?.facets.services ?? []).map(s => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          value={activeRelease}
          onChange={e => {
            onClearRelease?.();
            setRelease(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-neutral-200 bg-white px-2 py-1.5 text-xs dark:border-neutral-800 dark:bg-neutral-900"
        >
          <option value="">{t("All releases")}</option>
          {(overview.data?.facets.releases ?? []).map(r => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>

        <select
          value={level}
          onChange={e => {
            setLevel(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-neutral-200 bg-white px-2 py-1.5 text-xs dark:border-neutral-800 dark:bg-neutral-900"
        >
          <option value="">{t("All levels")}</option>
          <option value="fatal">fatal</option>
          <option value="error">error</option>
          <option value="warning">warning</option>
          <option value="info">info</option>
        </select>

        <select
          value={sortBy}
          onChange={e => setSortBy(e.target.value)}
          className="rounded-md border border-neutral-200 bg-white px-2 py-1.5 text-xs dark:border-neutral-800 dark:bg-neutral-900"
        >
          <option value="last_seen">{t("Sort: Last seen")}</option>
          <option value="events">{t("Sort: Most events")}</option>
          <option value="users">{t("Sort: Most users")}</option>
          <option value="first_seen">{t("Sort: Newest")}</option>
        </select>

        {userId && (
          <button
            type="button"
            onClick={() => setUserId("")}
            className="inline-flex items-center gap-1 rounded-full bg-neutral-200 px-2.5 py-1 text-xs dark:bg-neutral-800"
          >
            user: {userId} <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Bulk merge toolbar */}
      {selected.length >= 2 && (
        <div className="flex items-center justify-between rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs dark:border-blue-900/50 dark:bg-blue-950/30">
          <span>{t("{count} issues selected", { count: String(selected.length) })}</span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="default" disabled={busyId === "merge"} onClick={() => void handleMerge()}>
              <GitMerge className="h-3.5 w-3.5 mr-1" />
              {t("Merge into first")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
              {t("Cancel")}
            </Button>
          </div>
        </div>
      )}

      {/* Issues list */}
      {list.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-lg" />
          ))}
        </div>
      ) : issues.length === 0 ? (
        <Card className="p-8 text-center text-sm text-neutral-500 border-neutral-200 dark:border-neutral-800">
          <p className="font-medium text-neutral-800 dark:text-neutral-200">{t("No issues found")}</p>
          <p className="mt-1 text-xs">
            {t("Point your service's SENTRY_DSN to Rybbit (click DSN & SDK Setup above) or adjust filters.")}
          </p>
        </Card>
      ) : (
        <div className="divide-y divide-neutral-200 overflow-hidden rounded-lg border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
          {issues.map(issue => {
            const isChecked = selected.includes(issue.id);
            return (
              <div
                key={issue.id}
                className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 hover:bg-neutral-50 dark:hover:bg-neutral-850/50"
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={e =>
                    setSelected(prev => (e.target.checked ? [...prev, issue.id] : prev.filter(id => id !== issue.id)))
                  }
                  className="h-3.5 w-3.5 rounded border-neutral-300"
                />

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {issue.level === "fatal" ? (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600" />
                    ) : issue.level === "warning" ? (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                    )}
                    <span className="font-mono text-[11px] font-semibold text-neutral-500">{issue.short_id}</span>
                    {issue.status === "regressed" && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                        {t("Regressed")}
                      </span>
                    )}
                    {issue.status === "resolved" && (
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                        {t("Resolved")}
                      </span>
                    )}
                    {issue.status === "ignored" && (
                      <span className="rounded bg-neutral-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400">
                        {t("Ignored")}
                      </span>
                    )}
                    <Link
                      href={issueHref(issue.id)}
                      className="truncate text-sm font-medium text-neutral-900 hover:underline dark:text-neutral-100"
                    >
                      {issue.title}
                    </Link>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-neutral-500">
                    {issue.culprit && <span className="truncate max-w-[340px] font-mono">{issue.culprit}</span>}
                    {issue.service && (
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 dark:bg-neutral-800">{issue.service}</span>
                    )}
                    {issue.last_release && (
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono dark:bg-neutral-800">
                        {issue.last_release.slice(0, 12)}
                      </span>
                    )}
                    <span>{t("last {ago} ago", { ago: formatRelative(issue.last_seen) })}</span>
                  </div>
                </div>

                <div className="flex items-center gap-4 text-right text-xs tabular-nums">
                  <div>
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                      {(issue.period_events ?? issue.event_count).toLocaleString()}
                    </div>
                    <div className="text-[10px] text-neutral-500">{t("events")}</div>
                  </div>
                  <div>
                    <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                      {(issue.period_users ?? 0).toLocaleString()}
                    </div>
                    <div className="text-[10px] text-neutral-500">{t("users")}</div>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  {issue.status !== "resolved" ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      title={t("Resolve")}
                      disabled={busyId === issue.id}
                      onClick={() => void changeStatus(issue, "resolved")}
                    >
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      title={t("Reopen")}
                      disabled={busyId === issue.id}
                      onClick={() => void changeStatus(issue, "unresolved")}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {issue.status !== "ignored" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      title={t("Ignore")}
                      disabled={busyId === issue.id}
                      onClick={() => void changeStatus(issue, "ignored")}
                    >
                      <EyeOff className="h-3.5 w-3.5 text-neutral-400" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-neutral-500">
          <span>
            {t("Page {page} of {total} ({count} issues)", {
              page: String(page),
              total: String(totalPages),
              count: String(totalCount),
            })}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
              {t("Previous")}
            </Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>
              {t("Next")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
