"use client";

import { Activity, AlertCircle, Bell, Globe, Package } from "lucide-react";
import { useExtracted } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ErrorNameItem } from "@/api/analytics/endpoints";
import { useGetErrorNamesPaginated } from "@/api/analytics/hooks/errors/useGetErrorNames";
import { Pagination } from "@/components/pagination";
import { useSetPageTitle } from "@/hooks/useSetPageTitle";
import { useStore, useTimezone } from "@/lib/store";
import { cn } from "@/lib/utils";
import { DisabledOverlay } from "../../../components/DisabledOverlay";
import { NothingFound } from "../../../components/NothingFound";
import { SubHeader } from "../components/SubHeader/SubHeader";
import { AlertsTab } from "./components/AlertsTab";
import { EnableErrorTracking } from "./components/EnableErrorTracking";
import { ErrorListItem } from "./components/ErrorListItem";
import { ErrorListSkeleton } from "./components/ErrorListSkeleton";
import { IssuesWorkbench } from "./components/IssuesWorkbench";
import { ReleasesTab } from "./components/ReleasesTab";
import { UptimeTab } from "./components/UptimeTab";

const PAGE_SIZE = 10;

type ErrorsTab = "issues" | "releases" | "alerts" | "uptime" | "browser";
const VALID_TABS: readonly ErrorsTab[] = ["issues", "releases", "alerts", "uptime", "browser"];

export function BrowserErrorsView() {
  const t = useExtracted();
  const { site, time, filters } = useStore();
  const timeZone = useTimezone();

  const scope = JSON.stringify([site, time, filters, timeZone]);
  const [pageState, setPageState] = useState({ scope, pageIndex: 0 });
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  if (pageState.scope !== scope) {
    setPageState({ scope, pageIndex: 0 });
  }
  const pagination = { pageIndex: pageState.scope === scope ? pageState.pageIndex : 0, pageSize };
  const setPagination = (next: { pageIndex: number; pageSize: number }) => {
    setPageState({ scope, pageIndex: next.pageIndex });
    setPageSize(next.pageSize);
  };
  const [totalPages, setTotalPages] = useState(0);

  const pageNumber = pagination.pageIndex + 1;

  const {
    data: apiResponse,
    isLoading: isLoadingErrors,
    isError: isErrorErrors,
    error: errorsError,
    isPlaceholderData,
    isFetching,
  } = useGetErrorNamesPaginated({
    limit: pagination.pageSize,
    page: pageNumber,
  });

  const errorsDataArray: ErrorNameItem[] | undefined = apiResponse?.data;
  const totalCount: number | undefined = apiResponse?.totalCount;

  const table = {
    getState: () => ({
      pagination: {
        pageIndex: pagination.pageIndex,
        pageSize: pagination.pageSize,
      },
    }),
    getCanPreviousPage: () => pagination.pageIndex > 0,
    getCanNextPage: () => {
      if (totalCount === undefined) return true;
      return (pagination.pageIndex + 1) * pagination.pageSize < totalCount;
    },
    getPageCount: () => totalPages,
    setPageIndex: (index: number) => setPagination({ ...pagination, pageIndex: index }),
    previousPage: () => setPagination({ ...pagination, pageIndex: pagination.pageIndex - 1 }),
    nextPage: () => setPagination({ ...pagination, pageIndex: pagination.pageIndex + 1 }),
  };

  useEffect(() => {
    if (!isLoadingErrors && !isPlaceholderData && !isFetching) {
      if (totalCount !== undefined) {
        const pageCount = Math.ceil(totalCount / pagination.pageSize);
        setTotalPages(pageCount);
        if (pagination.pageIndex > 0 && pagination.pageIndex >= pageCount) {
          setPageState({ scope, pageIndex: Math.max(pageCount - 1, 0) });
        }
      } else if (errorsDataArray && errorsDataArray.length === 0 && pagination.pageIndex === 0) {
        setTotalPages(0);
      } else if (errorsDataArray && errorsDataArray.length < pagination.pageSize) {
        setTotalPages(pagination.pageIndex + 1);
      }
    } else if (pagination.pageIndex === 0 && isLoadingErrors && !errorsDataArray) {
      setTotalPages(0);
    }
  }, [
    apiResponse,
    totalCount,
    errorsDataArray,
    isLoadingErrors,
    isPlaceholderData,
    isFetching,
    pagination.pageIndex,
    pagination.pageSize,
    scope,
  ]);

  return (
    <div className="space-y-3">
      <EnableErrorTracking />
      {isLoadingErrors ? (
        <ErrorListSkeleton count={pagination.pageSize} />
      ) : isErrorErrors ? (
        <div className="text-center p-8 text-destructive">
          <p>{t("Error loading errors data")}</p>
          <p className="text-sm">{errorsError?.toString()}</p>
        </div>
      ) : errorsDataArray && errorsDataArray.length > 0 ? (
        <>
          <div aria-busy={isFetching} className={cn("transition-opacity", isPlaceholderData && "opacity-60")}>
            {errorsDataArray.map((errorItem: ErrorNameItem, index: number) => (
              <ErrorListItem key={`${errorItem.value}-${index}-${pagination.pageIndex}`} errorData={errorItem} />
            ))}
          </div>
          {totalPages > 0 && (
            <Pagination
              table={table}
              data={{ items: errorsDataArray || [], total: totalCount || 0 }}
              pagination={pagination}
              setPagination={setPagination}
              isLoading={isPlaceholderData}
              itemName={t("errors")}
            />
          )}
        </>
      ) : (
        <NothingFound
          title={t("No error events found")}
          description={t("Errors will appear here once error tracking is enabled and errors occur on your site.")}
        />
      )}
    </div>
  );
}

export default function Errors() {
  const t = useExtracted();
  const site = useStore(s => s.site);
  const searchParams = useSearchParams();
  const rawTab = searchParams?.get("tab") as ErrorsTab | null;
  const [tab, setTab] = useState<ErrorsTab>(rawTab && VALID_TABS.includes(rawTab) ? rawTab : "issues");
  const [releaseFilter, setReleaseFilter] = useState<string>("");

  useSetPageTitle("Errors");

  if (!site) {
    return null;
  }

  const tabs: Array<{ id: ErrorsTab; label: string; icon: React.ReactNode }> = [
    { id: "issues", label: t("Issues"), icon: <AlertCircle className="h-3.5 w-3.5" /> },
    { id: "releases", label: t("Releases"), icon: <Package className="h-3.5 w-3.5" /> },
    { id: "alerts", label: t("Alerts"), icon: <Bell className="h-3.5 w-3.5" /> },
    { id: "uptime", label: t("Uptime"), icon: <Activity className="h-3.5 w-3.5" /> },
    { id: "browser", label: t("Browser JS"), icon: <Globe className="h-3.5 w-3.5" /> },
  ];

  return (
    <DisabledOverlay message="errors" featurePath="errors">
      <div className="p-2 md:p-4 max-w-[1100px] mx-auto space-y-3">
        <SubHeader />

        <div className="flex flex-wrap items-center gap-1 border-b border-neutral-200 pb-2 dark:border-neutral-800">
          {tabs.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                tab === item.id
                  ? "bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900"
                  : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-850 dark:hover:text-neutral-100"
              )}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>

        {tab === "issues" && (
          <IssuesWorkbench initialRelease={releaseFilter} onClearRelease={() => setReleaseFilter("")} />
        )}
        {tab === "releases" && (
          <ReleasesTab
            onOpenRelease={rel => {
              setReleaseFilter(rel);
              setTab("issues");
            }}
          />
        )}
        {tab === "alerts" && <AlertsTab />}
        {tab === "uptime" && <UptimeTab />}
        {tab === "browser" && <BrowserErrorsView />}
      </div>
    </DisabledOverlay>
  );
}
