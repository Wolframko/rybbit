import { authedFetch } from "../../utils";

export interface ErrorIssue {
  id: string;
  short_id: string;
  title: string;
  type: string;
  value: string;
  culprit: string;
  level: "fatal" | "error" | "warning" | "info" | string;
  platform: string;
  service: string;
  environment: string;
  status: "unresolved" | "regressed" | "resolved" | "ignored" | string;
  resolved_in_release: string | null;
  first_release: string | null;
  last_release: string | null;
  first_seen: string;
  last_seen: string;
  event_count: number;
  period_events?: number;
  period_users?: number;
  affected_users?: number;
  events_24h?: number;
  releases?: string[];
  fingerprint?: string[];
  notes: string;
}

export interface IssuesOverview {
  total_events: number;
  active_issues: number;
  affected_users: number;
  fatal_events: number;
  error_events: number;
  warning_events: number;
  unresolved_issues: number;
  regressed_issues: number;
  resolved_issues: number;
  ignored_issues: number;
  time_series: Array<{ time: string; events: number; issues: number; users: number }>;
  facets: {
    services: string[];
    environments: string[];
    releases: string[];
  };
}

export interface IssuesListResponse {
  data: ErrorIssue[];
  totalCount: number;
  page: number;
  limit: number;
}

export interface StackFrame {
  filename: string;
  abs_path?: string;
  function: string;
  lineno: number | null;
  colno: number | null;
  in_app: boolean;
  context_line?: string;
  pre_context?: string[];
  post_context?: string[];
  symbolicated?: boolean;
  original_filename?: string;
}

export interface BreadcrumbItem {
  timestamp?: string | number;
  category?: string;
  type?: string;
  level?: string;
  message?: string;
  data?: Record<string, unknown>;
}

export interface IssueEventDetail {
  event_id: string;
  timestamp: string;
  level: string;
  platform: string;
  service: string;
  environment: string;
  release: string;
  type: string;
  value: string;
  title: string;
  culprit: string;
  route: string;
  http_method: string;
  http_status: number | null;
  user_id: string;
  session_id: string;
  trace_id: string;
  request_id: string;
  sdk_name: string;
  sdk_version: string;
  tags: Record<string, string>;
  contexts: Record<string, unknown>;
  extra: Record<string, unknown>;
  breadcrumbs: BreadcrumbItem[];
  frames: StackFrame[];
  request: Record<string, unknown>;
}

export interface IssueDetailResponse {
  issue: ErrorIssue;
  event: IssueEventDetail | null;
  links: {
    replaySessionId: string | null;
    aiTraceId: string | null;
    rybbitUserId: string | null;
  };
  recent_events: Array<{
    event_id: string;
    timestamp: string;
    release: string;
    environment: string;
    user_id: string;
    route: string;
    http_status: number | null;
  }>;
}

export interface SiteSentryDsn {
  site_id: number;
  public_key: string;
  dsn: string;
  envelope_url: string;
}

export interface ReleaseHealthRow {
  release: string;
  error_events: number;
  unique_issues: number;
  new_issues: number;
  regressed_issues: number;
  affected_users: number;
  crash_free_pct: number;
  sourcemap_count: number;
  sourcemap_bytes: number;
  first_seen: string | null;
  last_seen: string | null;
}

export interface SourceMapMeta {
  id: string;
  release: string;
  url_prefix: string;
  size_bytes: number;
  created_at: string;
}

export interface AlertRule {
  id: string;
  site_id: number;
  name: string;
  kind: "new_issue" | "regression" | "error_spike" | "ai_error_spike" | "uptime_down";
  enabled: boolean;
  channel: "telegram" | "webhook";
  config: {
    cooldown_minutes?: number;
    threshold?: number;
    window_minutes?: number;
    service?: string;
    environment?: string;
    level?: string;
    model?: string;
    http_status?: number;
    monitor_id?: string;
    chat_id?: string;
    webhook_url?: string;
    has_bot_token?: boolean;
    has_webhook_secret?: boolean;
  };
  last_triggered_at: string | null;
  created_at: string;
}

export interface AlertDelivery {
  id: string;
  rule_id: string;
  rule_name: string;
  channel: string;
  status: "sent" | "failed";
  summary: string;
  error_message: string | null;
  created_at: string;
}

export interface UptimeMonitor {
  id: string;
  site_id: number;
  name: string;
  url: string;
  method: string;
  interval_seconds: number;
  timeout_ms: number;
  expected_status: string;
  expected_body: string | null;
  enabled: boolean;
  last_status: "up" | "down" | null;
  last_status_code: number | null;
  last_latency_ms: number | null;
  last_error: string | null;
  last_checked_at: string | null;
  last_changed_at: string | null;
  consecutive_failures: number;
  uptime_24h_pct: number | null;
  uptime_7d_pct: number | null;
  avg_ms_24h: number | null;
  p95_ms_24h: number | null;
  recent_checks: Array<{
    timestamp: string;
    status: "up" | "down";
    status_code: number | null;
    response_time_ms: number;
    error_message: string;
  }>;
}

export async function updateErrorIssue(
  site: string | number,
  issueId: string,
  payload: { status?: string; resolved_in_release?: string | null; notes?: string }
) {
  return authedFetch(`/sites/${site}/issues/${encodeURIComponent(issueId)}`, undefined, {
    method: "PUT",
    data: payload,
  });
}

export async function mergeErrorIssues(site: string | number, primaryId: string, secondaryIds: string[]) {
  return authedFetch(`/sites/${site}/issues/merge`, undefined, {
    method: "POST",
    data: { primary_id: primaryId, secondary_ids: secondaryIds },
  });
}

export async function rotateSentryDsn(site: string | number): Promise<{ data: SiteSentryDsn }> {
  return authedFetch(`/sites/${site}/issues/dsn/rotate`, undefined, { method: "POST" });
}

export async function uploadReleaseSourceMap(
  site: string | number,
  release: string,
  payload: { url_prefix: string; map: string }
) {
  return authedFetch(`/sites/${site}/releases/${encodeURIComponent(release)}/sourcemaps`, undefined, {
    method: "POST",
    data: payload,
  });
}

export async function deleteReleaseSourceMap(site: string | number, release: string, mapId: string) {
  return authedFetch(`/sites/${site}/releases/${encodeURIComponent(release)}/sourcemaps/${encodeURIComponent(mapId)}`, undefined, {
    method: "DELETE",
  });
}

export async function createAlertRule(site: string | number, payload: Record<string, unknown>) {
  return authedFetch(`/sites/${site}/alerts`, undefined, { method: "POST", data: payload });
}

export async function updateAlertRule(site: string | number, ruleId: string, payload: Record<string, unknown>) {
  return authedFetch(`/sites/${site}/alerts/${encodeURIComponent(ruleId)}`, undefined, { method: "PUT", data: payload });
}

export async function deleteAlertRule(site: string | number, ruleId: string) {
  return authedFetch(`/sites/${site}/alerts/${encodeURIComponent(ruleId)}`, undefined, { method: "DELETE" });
}

export async function testAlertRule(site: string | number, ruleId: string): Promise<{ data: { ok: boolean; error?: string } }> {
  return authedFetch(`/sites/${site}/alerts/${encodeURIComponent(ruleId)}/test`, undefined, { method: "POST" });
}

export async function createUptimeMonitor(site: string | number, payload: Record<string, unknown>) {
  return authedFetch(`/sites/${site}/uptime`, undefined, { method: "POST", data: payload });
}

export async function updateUptimeMonitor(site: string | number, monitorId: string, payload: Record<string, unknown>) {
  return authedFetch(`/sites/${site}/uptime/${encodeURIComponent(monitorId)}`, undefined, { method: "PUT", data: payload });
}

export async function deleteUptimeMonitor(site: string | number, monitorId: string) {
  return authedFetch(`/sites/${site}/uptime/${encodeURIComponent(monitorId)}`, undefined, { method: "DELETE" });
}

export async function checkUptimeMonitorNow(site: string | number, monitorId: string) {
  return authedFetch(`/sites/${site}/uptime/${encodeURIComponent(monitorId)}/check`, undefined, { method: "POST" });
}
