"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  Cpu,
  EyeOff,
  RotateCcw,
  Save,
  Sparkles,
  User,
  Video,
} from "lucide-react";
import { useExtracted } from "next-intl";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useState } from "react";
import { updateErrorIssue } from "@/api/analytics/endpoints/issues";
import { useIssueDetail } from "@/api/analytics/hooks/errors/useIssues";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useSetPageTitle } from "@/hooks/useSetPageTitle";
import { getSiteRouteContext } from "@/lib/siteRoute";
import { cn } from "@/lib/utils";

export function IssueDetailView() {
  const t = useExtracted();
  const params = useParams();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const { siteId, privateKey } = getSiteRouteContext(pathname);
  const issueId = Array.isArray(params.issueId) ? params.issueId[0] : (params.issueId ?? "");

  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [appFramesOnly, setAppFramesOnly] = useState(false);
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const query = useIssueDetail(issueId, selectedEventId);
  const data = query.data;
  useSetPageTitle(data?.issue ? `${data.issue.short_id} · Errors` : "Issue");

  const basePath = (sub: string) => (privateKey ? `/${siteId}/${privateKey}/${sub}` : `/${siteId}/${sub}`);

  const handleUpdate = async (patch: { status?: string; notes?: string }) => {
    if (!siteId || !data?.issue) return;
    setSaving(true);
    try {
      await updateErrorIssue(siteId, data.issue.id, patch);
      void queryClient.invalidateQueries({ queryKey: ["issue-detail", issueId] });
      void queryClient.invalidateQueries({ queryKey: ["issues-list"] });
      void queryClient.invalidateQueries({ queryKey: ["issues-overview"] });
      if (patch.notes !== undefined) setNotesDraft(null);
    } finally {
      setSaving(false);
    }
  };

  if (query.isLoading) {
    return (
      <div className="p-4 max-w-[1100px] mx-auto space-y-3">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!data?.issue) {
    return (
      <div className="p-6 max-w-[1100px] mx-auto space-y-3">
        <Link href={basePath("errors")} className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" /> {t("Back to Errors")}
        </Link>
        <Card className="p-8 text-center text-sm text-neutral-500">{t("Issue not found")}</Card>
      </div>
    );
  }

  const { issue, event, links, recent_events } = data;
  const frames = event?.frames ? [...event.frames].reverse() : [];
  const visibleFrames = appFramesOnly ? frames.filter(f => f.in_app) : frames;
  const currentNotes = notesDraft ?? issue.notes ?? "";

  return (
    <div className="p-2 md:p-4 max-w-[1100px] mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={basePath("errors")} className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
          <ArrowLeft className="h-3.5 w-3.5" /> {t("Back to Issues")}
        </Link>
        <div className="flex items-center gap-2">
          {issue.status !== "resolved" ? (
            <Button size="sm" variant="default" disabled={saving} onClick={() => void handleUpdate({ status: "resolved" })}>
              <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> {t("Resolve")}
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void handleUpdate({ status: "unresolved" })}>
              <RotateCcw className="h-3.5 w-3.5 mr-1" /> {t("Reopen")}
            </Button>
          )}
          {issue.status !== "ignored" && (
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void handleUpdate({ status: "ignored" })}>
              <EyeOff className="h-3.5 w-3.5 mr-1" /> {t("Ignore")}
            </Button>
          )}
        </div>
      </div>

      {/* Issue header */}
      <Card className="p-4 space-y-2 border-neutral-200 dark:border-neutral-800">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-semibold text-neutral-500">{issue.short_id}</span>
          <span
            className={cn(
              "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase",
              issue.status === "regressed"
                ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                : issue.status === "resolved"
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
                  : issue.status === "ignored"
                    ? "bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400"
                    : "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300"
            )}
          >
            {issue.status}
          </span>
          <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] dark:bg-neutral-800">{issue.level}</span>
          {issue.service && <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] dark:bg-neutral-800">{issue.service}</span>}
          {issue.last_release && (
            <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] dark:bg-neutral-800">
              {issue.last_release}
            </span>
          )}
        </div>
        <h1 className="text-lg font-semibold break-words text-neutral-900 dark:text-neutral-100">{issue.title}</h1>
        {issue.culprit && <div className="font-mono text-xs text-neutral-500">{issue.culprit}</div>}

        <div className="flex flex-wrap items-center gap-4 pt-2 text-xs text-neutral-500">
          <span>
            {t("Total events")}: <strong className="text-neutral-900 dark:text-neutral-100">{issue.event_count.toLocaleString()}</strong>
          </span>
          <span>
            {t("24h")}: <strong className="text-neutral-900 dark:text-neutral-100">{(issue.events_24h ?? 0).toLocaleString()}</strong>
          </span>
          <span>
            {t("Users")}: <strong className="text-neutral-900 dark:text-neutral-100">{(issue.affected_users ?? 0).toLocaleString()}</strong>
          </span>
          <span>
            {t("First seen")}: {new Date(issue.first_seen).toLocaleString()}
          </span>
          <span>
            {t("Last seen")}: {new Date(issue.last_seen).toLocaleString()}
          </span>
        </div>

        {/* Cross-links to Session Replay, AI Trace, User Profile */}
        {(links.replaySessionId || links.aiTraceId || links.rybbitUserId || event?.user_id) && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
            {links.replaySessionId && (
              <Link
                href={`${basePath("replay")}?session=${encodeURIComponent(links.replaySessionId)}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-purple-200 bg-purple-50 px-2.5 py-1 text-xs font-medium text-purple-800 hover:bg-purple-100 dark:border-purple-900/50 dark:bg-purple-950/40 dark:text-purple-300"
              >
                <Video className="h-3.5 w-3.5" /> {t("Watch Session Replay")}
              </Link>
            )}
            {links.aiTraceId && (
              <Link
                href={basePath(`ai/${encodeURIComponent(links.aiTraceId)}`)}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300"
              >
                <Cpu className="h-3.5 w-3.5" /> {t("Open AI Trace Waterfall")}
              </Link>
            )}
            {(links.rybbitUserId || event?.user_id) && (
              <Link
                href={basePath(`user/${encodeURIComponent(links.rybbitUserId || event!.user_id)}`)}
                className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-850 dark:text-neutral-200"
              >
                <User className="h-3.5 w-3.5" /> {t("User Profile")}: {links.rybbitUserId || event?.user_id}
              </Link>
            )}
          </div>
        )}
      </Card>

      {/* Event occurrence selector */}
      {recent_events.length > 1 && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-neutral-500">{t("Occurrence")}:</span>
          <select
            value={event?.event_id ?? ""}
            onChange={e => setSelectedEventId(e.target.value)}
            className="rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-xs font-mono dark:border-neutral-800 dark:bg-neutral-900"
          >
            {recent_events.map(ev => (
              <option key={ev.event_id} value={ev.event_id}>
                {ev.timestamp} · {ev.release || "—"} · {ev.route || ev.environment}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Stacktrace */}
      {event && (
        <Card className="p-4 space-y-3 border-neutral-200 dark:border-neutral-800">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{t("Stack Trace")}</h2>
            {frames.length > 0 && (
              <label className="inline-flex items-center gap-1.5 text-xs text-neutral-500 cursor-pointer">
                <input
                  type="checkbox"
                  checked={appFramesOnly}
                  onChange={e => setAppFramesOnly(e.target.checked)}
                />
                {t("In-app frames only")}
              </label>
            )}
          </div>

          {visibleFrames.length === 0 ? (
            <div className="text-xs text-neutral-500">{t("No stack frames recorded for this event.")}</div>
          ) : (
            <div className="divide-y divide-neutral-200 rounded-md border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
              {visibleFrames.map((frame, idx) => (
                <div key={idx} className={cn("p-2.5 text-xs", frame.in_app ? "bg-white dark:bg-neutral-900" : "bg-neutral-50/70 dark:bg-neutral-950/60 opacity-80")}>
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                    <div className="truncate">
                      <span className="font-semibold text-neutral-900 dark:text-neutral-100">{frame.filename}</span>
                      {frame.lineno !== null && (
                        <span className="text-neutral-500">
                          :{frame.lineno}
                          {frame.colno !== null ? `:${frame.colno}` : ""}
                        </span>
                      )}
                      <span className="ml-2 text-blue-600 dark:text-blue-400">in {frame.function}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {frame.symbolicated && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                          <Sparkles className="h-2.5 w-2.5" /> sourcemap
                        </span>
                      )}
                      {frame.in_app && (
                        <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] text-blue-800 dark:bg-blue-900/40 dark:text-blue-300">
                          in-app
                        </span>
                      )}
                    </div>
                  </div>
                  {frame.context_line !== undefined && (
                    <pre className="mt-2 overflow-x-auto rounded bg-neutral-950 p-2 font-mono text-[11px] leading-relaxed text-neutral-300">
                      {(frame.pre_context ?? []).map((line, i) => (
                        <div key={`pre-${i}`} className="opacity-60">
                          {String((frame.lineno ?? 1) - (frame.pre_context?.length ?? 0) + i).padStart(4)} │ {line}
                        </div>
                      ))}
                      <div className="bg-rose-950/80 text-rose-100 font-semibold">
                        {String(frame.lineno ?? 1).padStart(4)} │ {frame.context_line}
                      </div>
                      {(frame.post_context ?? []).map((line, i) => (
                        <div key={`post-${i}`} className="opacity-60">
                          {String((frame.lineno ?? 1) + 1 + i).padStart(4)} │ {line}
                        </div>
                      ))}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Tags & Breadcrumbs */}
      {event && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="p-4 space-y-2 border-neutral-200 dark:border-neutral-800">
            <h2 className="text-sm font-semibold">{t("Tags & Metadata")}</h2>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(event.tags).map(([k, v]) => (
                <span
                  key={k}
                  className="inline-flex items-center rounded border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[11px] dark:border-neutral-800 dark:bg-neutral-950"
                >
                  <span className="text-neutral-500 mr-1">{k}:</span>
                  <span className="font-mono">{v}</span>
                </span>
              ))}
              {event.http_method && (
                <span className="inline-flex items-center rounded border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-mono dark:border-neutral-800 dark:bg-neutral-950">
                  {event.http_method} {event.route} ({event.http_status ?? "—"})
                </span>
              )}
              {event.sdk_name && (
                <span className="inline-flex items-center rounded border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-mono dark:border-neutral-800 dark:bg-neutral-950">
                  sdk: {event.sdk_name}/{event.sdk_version}
                </span>
              )}
            </div>
            {Object.keys(event.extra).length > 0 && (
              <details className="pt-2">
                <summary className="cursor-pointer text-xs font-medium text-neutral-500">{t("Extra JSON")}</summary>
                <pre className="mt-1.5 max-h-60 overflow-auto rounded bg-neutral-950 p-2 text-[11px] text-neutral-200">
                  {JSON.stringify(event.extra, null, 2)}
                </pre>
              </details>
            )}
            {Object.keys(event.request).length > 0 && (
              <details className="pt-1">
                <summary className="cursor-pointer text-xs font-medium text-neutral-500">{t("Request")}</summary>
                <pre className="mt-1.5 max-h-48 overflow-auto rounded bg-neutral-950 p-2 text-[11px] text-neutral-200">
                  {JSON.stringify(event.request, null, 2)}
                </pre>
              </details>
            )}
          </Card>

          <Card className="p-4 space-y-2 border-neutral-200 dark:border-neutral-800">
            <h2 className="text-sm font-semibold">{t("Breadcrumbs")}</h2>
            {event.breadcrumbs.length === 0 ? (
              <div className="text-xs text-neutral-500">{t("No breadcrumbs attached.")}</div>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-neutral-100 text-xs dark:divide-neutral-800">
                {event.breadcrumbs.map((b, i) => (
                  <div key={i} className="py-1.5 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
                        [{b.category ?? b.type ?? "log"}]
                      </span>{" "}
                      <span className="break-words">{b.message || JSON.stringify(b.data ?? {})}</span>
                    </div>
                    {b.level && <span className="text-[10px] text-neutral-400 shrink-0">{b.level}</span>}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Notes */}
      <Card className="p-4 space-y-2 border-neutral-200 dark:border-neutral-800">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">{t("Investigation Notes")}</h2>
          {notesDraft !== null && notesDraft !== issue.notes && (
            <Button size="sm" disabled={saving} onClick={() => void handleUpdate({ notes: currentNotes })}>
              <Save className="h-3.5 w-3.5 mr-1" /> {t("Save")}
            </Button>
          )}
        </div>
        <textarea
          rows={3}
          value={currentNotes}
          onChange={e => setNotesDraft(e.target.value)}
          placeholder={t("Add root cause, PR link, or workaround notes...")}
          className="w-full rounded-md border border-neutral-200 bg-white p-2 text-xs outline-none focus:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-950"
        />
      </Card>
    </div>
  );
}
