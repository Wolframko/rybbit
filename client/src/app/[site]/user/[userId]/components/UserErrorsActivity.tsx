"use client";

import { AlertCircle, AlertTriangle } from "lucide-react";
import { useExtracted } from "next-intl";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useIssuesList } from "@/api/analytics/hooks/errors/useIssues";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useStore } from "@/lib/store";
import { OpenInLink, ProfileCardHeader } from "./ProfileCard";

export function UserErrorsActivity({ userId }: { userId: string }) {
  const t = useExtracted();
  const { site } = useParams();
  const privateKey = useStore(s => s.privateKey);
  const enabled = Boolean(userId);

  const list = useIssuesList({ user_id: userId, status: "all", limit: 5, page: 1 }, { enabled });
  if (!enabled) return null;

  const issues = list.data?.data ?? [];
  if (!list.isLoading && issues.length === 0) return null;

  const siteStr = Array.isArray(site) ? site[0] : site;
  const errBase = privateKey ? `/${siteStr}/${privateKey}/errors` : `/${siteStr}/errors`;

  return (
    <Card>
      <div className="p-4 space-y-3">
        <ProfileCardHeader
          title={t("Error Issues")}
          note={t("{count} issues in period", { count: String(list.data?.totalCount ?? issues.length) })}
          right={<OpenInLink href={`${errBase}?user_id=${encodeURIComponent(userId)}`}>{t("Open in Errors")}</OpenInLink>}
        />
        {list.isLoading ? (
          <Skeleton className="h-20 w-full rounded" />
        ) : (
          <div className="divide-y divide-neutral-150 dark:divide-neutral-850 text-xs">
            {issues.map(issue => (
              <Link
                key={issue.id}
                href={`${errBase}/${encodeURIComponent(issue.id)}`}
                className="flex items-center justify-between gap-2 py-2 hover:underline"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {issue.level === "warning" ? (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                  )}
                  <span className="font-mono text-[11px] text-neutral-500">{issue.short_id}</span>
                  <span className="truncate font-medium text-neutral-900 dark:text-neutral-100">{issue.title}</span>
                </div>
                <span className="shrink-0 tabular-nums text-neutral-500">
                  {issue.period_events ?? issue.event_count}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
