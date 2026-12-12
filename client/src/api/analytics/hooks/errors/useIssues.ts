import { useAnalyticsQuery } from "../../useAnalyticsQuery";
import type {
  AlertDelivery,
  AlertRule,
  IssueDetailResponse,
  IssuesListResponse,
  IssuesOverview,
  ReleaseHealthRow,
  SiteSentryDsn,
  SourceMapMeta,
  UptimeMonitor,
} from "../../endpoints/issues";

export interface IssueFilters {
  status?: string;
  level?: string;
  service?: string;
  environment?: string;
  release?: string;
  user_id?: string;
  trace_id?: string;
  search?: string;
  sort_by?: string;
  page?: number;
  limit?: number;
  bucket?: string;
}

function cleanParams(obj: Record<string, string | number | undefined>) {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== "") out[k] = v;
  }
  return out;
}

export function useIssuesOverview(filters: IssueFilters = {}, options?: { enabled?: boolean }) {
  return useAnalyticsQuery<IssuesOverview>({
    key: ["issues-overview", filters],
    path: "issues/overview",
    params: cleanParams({ ...filters }),
    useFilters: false,
    enabled: options?.enabled,
    staleTime: 15_000,
  });
}

export function useIssuesList(filters: IssueFilters = {}, options?: { enabled?: boolean }) {
  return useAnalyticsQuery<IssuesListResponse>({
    key: ["issues-list", filters],
    path: "issues",
    params: cleanParams({ ...filters }),
    useFilters: false,
    unwrap: false,
    enabled: options?.enabled,
    staleTime: 15_000,
  });
}

export function useIssueDetail(issueId: string | null | undefined, eventId?: string | null) {
  return useAnalyticsQuery<IssueDetailResponse>({
    key: ["issue-detail", issueId, eventId ?? "latest"],
    path: `issues/${encodeURIComponent(issueId ?? "")}`,
    params: eventId ? { eventId } : undefined,
    useTime: false,
    useFilters: false,
    enabled: Boolean(issueId),
    staleTime: 10_000,
  });
}

export function useSiteSentryDsn(enabled = true) {
  return useAnalyticsQuery<SiteSentryDsn>({
    key: ["site-sentry-dsn"],
    path: "issues/dsn",
    useTime: false,
    useFilters: false,
    enabled,
    staleTime: 60_000,
  });
}

export function useReleases(days = 30, enabled = true) {
  return useAnalyticsQuery<ReleaseHealthRow[]>({
    key: ["releases-health", days],
    path: "releases",
    params: { days },
    useTime: false,
    useFilters: false,
    enabled,
    staleTime: 30_000,
  });
}

export function useReleaseSourceMaps(release: string | null | undefined) {
  return useAnalyticsQuery<SourceMapMeta[]>({
    key: ["release-sourcemaps", release],
    path: `releases/${encodeURIComponent(release ?? "")}/sourcemaps`,
    useTime: false,
    useFilters: false,
    enabled: Boolean(release),
    staleTime: 30_000,
  });
}

export function useAlertRules(enabled = true) {
  return useAnalyticsQuery<AlertRule[]>({
    key: ["alert-rules"],
    path: "alerts",
    useTime: false,
    useFilters: false,
    enabled,
    staleTime: 15_000,
  });
}

export function useAlertDeliveries(enabled = true) {
  return useAnalyticsQuery<AlertDelivery[]>({
    key: ["alert-deliveries"],
    path: "alerts/deliveries",
    params: { limit: 30 },
    useTime: false,
    useFilters: false,
    enabled,
    staleTime: 15_000,
  });
}

export function useUptimeMonitors(enabled = true) {
  return useAnalyticsQuery<UptimeMonitor[]>({
    key: ["uptime-monitors"],
    path: "uptime",
    useTime: false,
    useFilters: false,
    enabled,
    staleTime: 15_000,
  });
}
