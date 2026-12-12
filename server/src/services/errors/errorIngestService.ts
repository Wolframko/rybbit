import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "../../db/postgres/postgres.js";
import { createServiceLogger } from "../../lib/logger/logger.js";
import { alertService } from "../alerts/alertService.js";
import { errorEventQueue, type ErrorEventRow } from "./errorEventQueue.js";
import type { ParsedSentryEvent } from "./sentryParser.js";
import { symbolicateFrames } from "./sourceMaps.js";

const logger = createServiceLogger("error-ingest");

function formatClickhouseDateTime64(ms: number): string {
  return new Date(ms).toISOString().replace("T", " ").replace("Z", "");
}

export async function getOrCreateSiteSentryKey(siteId: number): Promise<string> {
  const existing = await sql<{ public_key: string }[]>`
    SELECT public_key FROM site_sentry_keys WHERE site_id = ${siteId}
  `;
  if (existing[0]?.public_key) return existing[0].public_key;

  const key = randomBytes(16).toString("hex");
  const inserted = await sql<{ public_key: string }[]>`
    INSERT INTO site_sentry_keys (site_id, public_key)
    VALUES (${siteId}, ${key})
    ON CONFLICT (site_id) DO UPDATE SET site_id = EXCLUDED.site_id
    RETURNING public_key
  `;
  return inserted[0].public_key;
}

export async function rotateSiteSentryKey(siteId: number): Promise<string> {
  const key = randomBytes(16).toString("hex");
  const rows = await sql<{ public_key: string }[]>`
    INSERT INTO site_sentry_keys (site_id, public_key)
    VALUES (${siteId}, ${key})
    ON CONFLICT (site_id) DO UPDATE SET public_key = EXCLUDED.public_key
    RETURNING public_key
  `;
  return rows[0].public_key;
}

export async function verifySiteSentryKey(siteId: number, presentedKey: string): Promise<boolean> {
  if (!presentedKey) return false;
  const rows = await sql<{ public_key: string }[]>`
    SELECT public_key FROM site_sentry_keys WHERE site_id = ${siteId}
  `;
  return rows[0]?.public_key === presentedKey;
}

interface UpsertIssueResult {
  issueId: string;
  shortId: string;
  transition: "created" | "regressed" | "updated";
}

async function upsertIssue(siteId: number, event: ParsedSentryEvent): Promise<UpsertIssueResult> {
  const eventTime = new Date(event.timestampMs);

  return sql.begin(async tx => {
    const existing = await tx<
      {
        id: string;
        short_id: string;
        status: string;
        resolved_in_release: string | null;
        merged_into: string | null;
      }[]
    >`
      SELECT id, short_id, status, resolved_in_release, merged_into
      FROM error_issues
      WHERE site_id = ${siteId} AND fingerprint_hash = ${event.fingerprintHash}
      FOR UPDATE
    `;

    if (existing.length > 0) {
      let target = existing[0];
      // Follow merge chain (at most one hop, guarded against cycles)
      if (target.merged_into) {
        const primary = await tx<
          { id: string; short_id: string; status: string; resolved_in_release: string | null }[]
        >`
          SELECT id, short_id, status, resolved_in_release
          FROM error_issues
          WHERE id = ${target.merged_into} AND site_id = ${siteId}
          FOR UPDATE
        `;
        if (primary[0]) {
          target = { ...primary[0], merged_into: null };
        }
      }

      const shouldRegress =
        target.status === "resolved" &&
        (!target.resolved_in_release || (event.release !== "" && event.release !== target.resolved_in_release));

      const nextStatus = shouldRegress ? "regressed" : target.status;

      await tx`
        UPDATE error_issues
        SET
          last_seen = GREATEST(last_seen, ${eventTime}),
          last_release = CASE WHEN ${event.release} <> '' THEN ${event.release} ELSE last_release END,
          level = ${event.level},
          event_count = event_count + 1,
          status = ${nextStatus},
          updated_at = NOW()
        WHERE id = ${target.id}
      `;

      return {
        issueId: target.id,
        shortId: target.short_id,
        transition: shouldRegress ? "regressed" : "updated",
      };
    }

    const seqRows = await tx<{ last_seq: number }[]>`
      INSERT INTO error_issue_counters (site_id, last_seq)
      VALUES (${siteId}, 1)
      ON CONFLICT (site_id) DO UPDATE SET last_seq = error_issue_counters.last_seq + 1
      RETURNING last_seq
    `;
    const shortId = `ERR-${seqRows[0].last_seq}`;
    const issueId = randomUUID();

    await tx`
      INSERT INTO error_issues (
        id, site_id, short_id, fingerprint_hash, fingerprint,
        title, type, value, culprit, level, platform, service, environment,
        status, first_release, last_release, first_seen, last_seen, event_count
      )
      VALUES (
        ${issueId},
        ${siteId},
        ${shortId},
        ${event.fingerprintHash},
        ${JSON.stringify(event.fingerprint)},
        ${event.title},
        ${event.type},
        ${event.value},
        ${event.culprit},
        ${event.level},
        ${event.platform},
        ${event.service},
        ${event.environment},
        'unresolved',
        ${event.release || null},
        ${event.release || null},
        ${eventTime},
        ${eventTime},
        1
      )
    `;

    return { issueId, shortId, transition: "created" };
  });
}

export async function ingestSentryEvents(
  siteId: number,
  events: ParsedSentryEvent[]
): Promise<{ accepted: number; issueIds: string[] }> {
  if (events.length === 0) return { accepted: 0, issueIds: [] };

  const rows: ErrorEventRow[] = [];
  const issueIds: string[] = [];

  for (const event of events) {
    try {
      const symbolicatedFrames = await symbolicateFrames(siteId, event.release, event.frames);
      const { issueId, shortId, transition } = await upsertIssue(siteId, event);
      issueIds.push(issueId);

      rows.push({
        site_id: siteId,
        event_id: event.eventId,
        issue_id: issueId,
        fingerprint_hash: event.fingerprintHash,
        timestamp: formatClickhouseDateTime64(event.timestampMs),
        level: event.level,
        platform: event.platform,
        service: event.service,
        environment: event.environment,
        release: event.release,
        type: event.type,
        value: event.value,
        title: event.title,
        culprit: event.culprit,
        route: event.route,
        http_method: event.httpMethod,
        http_status: event.httpStatus,
        user_id: event.userId,
        session_id: event.sessionId,
        trace_id: event.traceId,
        request_id: event.requestId,
        tags: JSON.stringify(event.tags),
        contexts: JSON.stringify(event.contexts),
        extra: JSON.stringify(event.extra),
        breadcrumbs: JSON.stringify(event.breadcrumbs),
        frames: JSON.stringify(symbolicatedFrames),
        request: JSON.stringify(event.request),
        sdk_name: event.sdkName,
        sdk_version: event.sdkVersion,
      });

      if (transition === "created" || transition === "regressed") {
        void alertService.onIssueLifecycle(transition === "created" ? "new_issue" : "regression", {
          siteId,
          issueId,
          shortId,
          title: event.title,
          service: event.service,
          environment: event.environment,
          level: event.level,
          release: event.release,
          route: event.route,
        });
      }
    } catch (err) {
      logger.error({ err, siteId, eventId: event.eventId }, "Failed to ingest Sentry event");
    }
  }

  const accepted = errorEventQueue.add(rows);
  return { accepted, issueIds };
}
