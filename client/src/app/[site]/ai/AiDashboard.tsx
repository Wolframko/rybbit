"use client";

import type { TimeBucket } from "@rybbit/shared";
import { ArrowUpRight, Cpu, X } from "lucide-react";
import { useExtracted } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  useAiModels,
  useAiOverview,
  useAiTimeSeries,
  useAiTools,
  useAiTraces,
  useAiUsers,
} from "@/api/analytics/hooks/ai/useAiObservability";
import { useSetPageTitle } from "@/hooks/useSetPageTitle";
import { getSiteRouteContext } from "@/lib/siteRoute";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { SubHeader } from "../components/SubHeader/SubHeader";
import { AiModelsTable, AiToolsTable, AiUsersTable } from "./components/AiBreakdowns";
import { AiOverviewBand } from "./components/AiOverviewBand";
import { AiTimeSeriesChart } from "./components/AiTimeSeriesChart";
import { AiTracesTable } from "./components/AiTracesTable";

type AiTab = "overview" | "traces" | "models" | "tools" | "users";
const VALID_TABS: readonly AiTab[] = ["overview", "traces", "models", "tools", "users"];

export function AiDashboard() {
  const t = useExtracted();
  useSetPageTitle("AI Observability");

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const site = useStore(state => state.site);
  const bucket = useStore(state => state.bucket) as TimeBucket;

  const rawTab = searchParams.get("tab") as AiTab | null;
  const initialTab: AiTab = rawTab && VALID_TABS.includes(rawTab) ? rawTab : "overview";

  const rawScope = searchParams.get("scope");
  const initialScope: "runs" | "gpu" =
    rawScope === "gpu" || searchParams.get("provider") === "strata-gpu" ? "gpu" : "runs";

  const [tab, setTab] = useState<AiTab>(initialTab);
  const [scope, setScope] = useState<"runs" | "gpu">(initialScope);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState(() => searchParams.get("search") ?? "");
  const [status, setStatus] = useState(() => searchParams.get("status") ?? "");
  const [modelFilter, setModelFilter] = useState(() => searchParams.get("model") ?? "");
  const [providerFilter, setProviderFilter] = useState(() => searchParams.get("provider") ?? "");
  const [userFilter, setUserFilter] = useState(() => searchParams.get("user_id") ?? "");
  const [sortBy, setSortBy] = useState("start_time");

  const effectiveScope: "runs" | "gpu" = providerFilter === "strata-gpu" ? "gpu" : scope;
  const filters = {
    model: modelFilter || undefined,
    provider: providerFilter || (effectiveScope === "gpu" ? "strata-gpu" : undefined),
    scope: effectiveScope,
    user_id: userFilter || undefined,
    status: status || undefined,
    search: search || undefined,
  };
  const modelTableFilters = {
    model: modelFilter || undefined,
    provider: providerFilter || undefined,
    user_id: userFilter || undefined,
    status: status || undefined,
    search: search || undefined,
  };

  const overview = useAiOverview(filters);
  const timeSeries = useAiTimeSeries(bucket || "hour", filters);
  const traces = useAiTraces({
    ...filters,
    sort_by: sortBy,
    sort_dir: "desc",
    limit: tab === "overview" ? 10 : 25,
    page: tab === "overview" ? 1 : page,
  });
  const models = useAiModels(modelTableFilters);
  const tools = useAiTools(filters);
  const users = useAiUsers(filters);

  const { siteId, privateKey } = getSiteRouteContext(pathname);

  const openTrace = (traceId: string) => {
    if (!siteId) return;
    const base = privateKey ? `/${siteId}/${privateKey}/ai` : `/${siteId}/ai`;
    router.push(`${base}/${encodeURIComponent(traceId)}`);
  };

  const getUserProfileHref = (rybbitUserId: string) => {
    if (!siteId) return "#";
    const base = privateKey ? `/${siteId}/${privateKey}/user` : `/${siteId}/user`;
    return `${base}/${encodeURIComponent(rybbitUserId)}`;
  };

  const activeUserMatch = userFilter
    ? (users.data ?? []).find(u => u.user_id === userFilter || u.rybbit_user_id === userFilter)
    : undefined;
  const activeUserLabel = activeUserMatch?.user_display_name || userFilter;
  const activeUserProfileId = activeUserMatch?.rybbit_user_id ?? null;

  const isEmpty = !overview.isLoading && (overview.data?.traces ?? 0) === 0;

  return (
    <div className="mx-auto max-w-[1360px] space-y-3 p-2 md:p-4">
      <SubHeader />

      {/* Section Header + Tabs + Scope Switch + Active AI Filter Chips */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-neutral-150 bg-white p-0.5 dark:border-neutral-850 dark:bg-neutral-900">
            {(
              [
                ["overview", t("Overview")],
                ["traces", t("Traces")],
                ["models", t("Models")],
                ["tools", t("Tools")],
                ["users", t("Users")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                  tab === id
                    ? "bg-emerald-600 text-white dark:bg-emerald-600 dark:text-neutral-50"
                    : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-neutral-150 bg-white p-0.5 dark:border-neutral-850 dark:bg-neutral-900">
            {(
              [
                ["runs", t("Agent Runs")],
                ["gpu", t("GPU Engine")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setScope(id);
                  if (id === "runs" && providerFilter === "strata-gpu") setProviderFilter("");
                  setPage(1);
                }}
                className={cn(
                  "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                  effectiveScope === id
                    ? "bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900"
                    : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {(modelFilter || providerFilter || userFilter) && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {modelFilter && (
              <button
                type="button"
                onClick={() => {
                  setModelFilter("");
                  setPage(1);
                }}
                className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-white px-2 py-1 text-neutral-700 hover:text-neutral-950 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 cursor-pointer"
              >
                <span>
                  {t("Model")}: <strong>{modelFilter}</strong>
                </span>
                <X className="h-3 w-3" />
              </button>
            )}
            {providerFilter && (
              <button
                type="button"
                onClick={() => {
                  setProviderFilter("");
                  setPage(1);
                }}
                className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-white px-2 py-1 text-neutral-700 hover:text-neutral-950 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 cursor-pointer"
              >
                <span>
                  {t("Provider")}: <strong>{providerFilter}</strong>
                </span>
                <X className="h-3 w-3" />
              </button>
            )}
            {userFilter && (
              <div className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-white px-2 py-1 text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300">
                <span>
                  {t("User")}: <strong>{activeUserLabel}</strong>
                </span>
                {activeUserProfileId && (
                  <Link
                    href={getUserProfileHref(activeUserProfileId)}
                    prefetch={false}
                    title={t("Open user profile")}
                    className="inline-flex items-center text-emerald-600 hover:text-emerald-500 dark:text-emerald-400"
                  >
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setUserFilter("");
                    setPage(1);
                  }}
                  aria-label={t("Clear user filter")}
                  className="text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <AiOverviewBand data={overview.data} isLoading={overview.isLoading} />

      {isEmpty && !search && !status && !modelFilter && !providerFilter && !userFilter && (
        <div className="rounded-lg border border-neutral-150 bg-white p-5 dark:border-neutral-850 dark:bg-neutral-900">
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950">
              <Cpu className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="min-w-0 flex-1 space-y-2 text-xs">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                {t("Connect OTLP AI Telemetry")}
              </h3>
              <p className="text-neutral-600 dark:text-neutral-400">
                {t(
                  "Send OpenTelemetry JSON traces (Octopus, Langfuse OTLP v4, or GenAI SDKs) to start inspecting per-turn GPU prefill, decode, wrapper overhead, Guardrails, and tool latency."
                )}
              </p>
              <pre className="overflow-x-auto rounded border border-neutral-200 bg-neutral-50 p-3 font-mono text-[11px] text-neutral-800 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-200">
{`POST /api/otel/v1/traces
Authorization: Bearer <RYBBIT_API_KEY>
X-Rybbit-Site-Id: ${site || "1"}
Content-Type: application/json

# Octopus (.env):
RYBBIT_AI_URL=http://<rybbit-host>:18840
RYBBIT_AI_SITE_ID=${site || "1"}
RYBBIT_AI_API_KEY=<RYBBIT_API_KEY>`}
              </pre>
            </div>
          </div>
        </div>
      )}

      {tab === "overview" && (
        <div className="space-y-3">
          <AiTimeSeriesChart data={timeSeries.data} isLoading={timeSeries.isLoading} />

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                {t("Models")}
              </h3>
              {(models.data?.length ?? 0) > 8 && (
                <button
                  type="button"
                  onClick={() => setTab("models")}
                  className="text-xs font-medium text-emerald-600 hover:text-emerald-500 dark:text-emerald-400 cursor-pointer"
                >
                  {t("View all")} →
                </button>
              )}
            </div>
            <AiModelsTable
              models={(models.data ?? []).slice(0, 8)}
              isLoading={models.isLoading}
              onSelectModel={(m, p) => {
                setModelFilter(m);
                setProviderFilter(p);
                setScope(p === "strata-gpu" ? "gpu" : "runs");
                setPage(1);
                setTab("traces");
              }}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  {t("Slowest Tools")}
                </h3>
                {(tools.data?.length ?? 0) > 6 && (
                  <button
                    type="button"
                    onClick={() => setTab("tools")}
                    className="text-xs font-medium text-emerald-600 hover:text-emerald-500 dark:text-emerald-400 cursor-pointer"
                  >
                    {t("View all")} →
                  </button>
                )}
              </div>
              <AiToolsTable tools={(tools.data ?? []).slice(0, 6)} isLoading={tools.isLoading} compact />
            </div>

            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  {t("Top AI Users")}
                </h3>
                {(users.data?.length ?? 0) > 6 && (
                  <button
                    type="button"
                    onClick={() => setTab("users")}
                    className="text-xs font-medium text-emerald-600 hover:text-emerald-500 dark:text-emerald-400 cursor-pointer"
                  >
                    {t("View all")} →
                  </button>
                )}
              </div>
              <AiUsersTable
                users={(users.data ?? []).slice(0, 6)}
                isLoading={users.isLoading}
                compact
                onSelectUser={u => {
                  setUserFilter(u);
                  setPage(1);
                  setTab("traces");
                }}
                getUserProfileHref={getUserProfileHref}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                {t("Recent Traces")}
              </h3>
              <button
                type="button"
                onClick={() => setTab("traces")}
                className="text-xs font-medium text-emerald-600 hover:text-emerald-500 dark:text-emerald-400 cursor-pointer"
              >
                {t("View all traces")} →
              </button>
            </div>
            <AiTracesTable
              traces={traces.data?.data ?? []}
              totalCount={traces.data?.totalCount ?? 0}
              isLoading={traces.isLoading}
              isFetching={traces.isFetching}
              page={1}
              pageSize={10}
              search={search}
              status={status}
              sortBy={sortBy}
              onPageChange={() => setTab("traces")}
              onSearchChange={val => {
                setSearch(val);
                setTab("traces");
              }}
              onStatusChange={val => {
                setStatus(val);
                setTab("traces");
              }}
              onSortChange={val => {
                setSortBy(val);
                setTab("traces");
              }}
              onSelectTrace={openTrace}
              getUserProfileHref={getUserProfileHref}
            />
          </div>
        </div>
      )}

      {tab === "traces" && (
        <AiTracesTable
          traces={traces.data?.data ?? []}
          totalCount={traces.data?.totalCount ?? 0}
          isLoading={traces.isLoading}
          isFetching={traces.isFetching}
          page={page}
          pageSize={25}
          search={search}
          status={status}
          sortBy={sortBy}
          onPageChange={setPage}
          onSearchChange={setSearch}
          onStatusChange={setStatus}
          onSortChange={setSortBy}
          onSelectTrace={openTrace}
          getUserProfileHref={getUserProfileHref}
        />
      )}

      {tab === "models" && (
        <AiModelsTable
          models={models.data ?? []}
          isLoading={models.isLoading}
          onSelectModel={(m, p) => {
            setModelFilter(m);
            setProviderFilter(p);
            setScope(p === "strata-gpu" ? "gpu" : "runs");
            setPage(1);
            setTab("traces");
          }}
        />
      )}

      {tab === "tools" && <AiToolsTable tools={tools.data ?? []} isLoading={tools.isLoading} />}

      {tab === "users" && (
        <AiUsersTable
          users={users.data ?? []}
          isLoading={users.isLoading}
          onSelectUser={u => {
            setUserFilter(u);
            setPage(1);
            setTab("traces");
          }}
          getUserProfileHref={getUserProfileHref}
        />
      )}
    </div>
  );
}
