import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { RybbitApiClient } from "../apiClient.js";
import { siteIdInput, timeInputs } from "../inputs.js";
import { ok, readOnly, siteQuery, type ScopeCheck, type ToolGuard } from "./shared.js";

const looseOutput = z.object({ data: z.any().optional(), totalCount: z.number().optional() }).passthrough();

export function registerErrorTrackingTools(
  server: McpServer,
  api: RybbitApiClient,
  guard: ToolGuard,
  allowed: ScopeCheck
): void {
  if (allowed("analytics", "read")) {
    server.registerTool(
      "list_error_issues",
      {
        title: "List Sentry error issues",
        description:
          "List grouped error issues (Sentry-compatible) for a site, filterable by status (open/unresolved/regressed/resolved/ignored/all), level, service, environment, release, user_id, trace_id, or search query.",
        inputSchema: {
          site_id: siteIdInput,
          ...timeInputs,
          status: z.enum(["open", "unresolved", "regressed", "resolved", "ignored", "all"]).optional(),
          level: z.enum(["fatal", "error", "warning", "info"]).optional(),
          service: z.string().optional(),
          environment: z.string().optional(),
          release: z.string().optional(),
          user_id: z.string().optional(),
          trace_id: z.string().optional(),
          search: z.string().optional(),
          sort_by: z.enum(["last_seen", "first_seen", "events", "users"]).optional(),
          limit: z.number().int().min(1).max(100).optional(),
          page: z.number().int().min(1).optional(),
        },
        outputSchema: looseOutput,
        annotations: readOnly,
      },
      guard(
        async ({
          site_id,
          status,
          level,
          service,
          environment,
          release,
          user_id,
          trace_id,
          search,
          sort_by,
          limit,
          page,
          ...rest
        }) =>
          ok(
            await api.call("GET", `/sites/${site_id}/issues`, {
              query: {
                ...siteQuery(rest),
                status,
                level,
                service,
                environment,
                release,
                user_id,
                trace_id,
                search,
                sort_by,
                limit,
                page,
              },
            })
          )
      )
    );

    server.registerTool(
      "get_error_issue",
      {
        title: "Get error issue detail and stacktrace",
        description:
          "Fetch full details of an error issue by UUID or short ID (e.g. ERR-12): symbolicated stacktrace with source context, breadcrumbs, tags, request info, recent occurrences, and linked Session Replay / AI Trace IDs.",
        inputSchema: {
          site_id: siteIdInput,
          issue_id: z.string().min(1).describe("Issue UUID or short ID like ERR-12."),
          event_id: z.string().optional().describe("Optional specific occurrence event_id."),
        },
        outputSchema: looseOutput,
        annotations: readOnly,
      },
      guard(async ({ site_id, issue_id, event_id }) =>
        ok(
          await api.call("GET", `/sites/${site_id}/issues/${encodeURIComponent(issue_id)}`, {
            query: event_id ? { eventId: event_id } : undefined,
          })
        )
      )
    );

    server.registerTool(
      "get_release_health",
      {
        title: "Get release health summary",
        description:
          "Release health metrics per release: error counts, new issues, regressed issues, affected users, crash-free session %, and uploaded sourcemap count.",
        inputSchema: {
          site_id: siteIdInput,
          days: z.number().int().min(1).max(90).optional(),
        },
        outputSchema: looseOutput,
        annotations: readOnly,
      },
      guard(async ({ site_id, days }) =>
        ok(await api.call("GET", `/sites/${site_id}/releases`, { query: days ? { days } : undefined }))
      )
    );

    server.registerTool(
      "get_uptime_status",
      {
        title: "Get uptime monitors status",
        description:
          "Current status (up/down), 24h & 7d uptime %, p95 latency, and recent check history for all uptime healthcheck monitors on a site.",
        inputSchema: {
          site_id: siteIdInput,
        },
        outputSchema: looseOutput,
        annotations: readOnly,
      },
      guard(async ({ site_id }) => ok(await api.call("GET", `/sites/${site_id}/uptime`)))
    );

    server.registerTool(
      "list_alert_rules",
      {
        title: "List alert rules and deliveries",
        description: "List configured Telegram/Webhook alert rules for a site.",
        inputSchema: {
          site_id: siteIdInput,
        },
        outputSchema: looseOutput,
        annotations: readOnly,
      },
      guard(async ({ site_id }) => ok(await api.call("GET", `/sites/${site_id}/alerts`)))
    );
  }

  if (allowed("sites", "write")) {
    server.registerTool(
      "update_error_issue",
      {
        title: "Resolve, ignore, or annotate an error issue",
        description:
          "Update status (unresolved, resolved, ignored) or notes of a Sentry error issue. Resolving records resolved_in_release so future occurrences in a newer release trigger a regression.",
        inputSchema: {
          site_id: siteIdInput,
          issue_id: z.string().min(1),
          status: z.enum(["unresolved", "resolved", "ignored"]).optional(),
          resolved_in_release: z.string().nullable().optional(),
          notes: z.string().max(4000).optional(),
        },
        outputSchema: looseOutput,
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      guard(async ({ site_id, issue_id, status, resolved_in_release, notes }) =>
        ok(
          await api.call("PUT", `/sites/${site_id}/issues/${encodeURIComponent(issue_id)}`, {
            body: { status, resolved_in_release, notes },
          })
        )
      )
    );
  }
}
