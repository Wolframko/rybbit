import { randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { clickhouse } from "../../db/clickhouse/clickhouse.js";
import { sql } from "../../db/postgres/postgres.js";
import { checkApiKey } from "../../lib/auth-utils.js";
import { timingSafeStringEqual } from "../../lib/signedToken.js";
import { decodeSourceMap, invalidateSourceMapCache } from "../../services/errors/sourceMaps.js";

export async function listReleases(
  request: FastifyRequest<{ Params: { siteId: string }; Querystring: { days?: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const days = Math.min(90, Math.max(1, Number(request.query.days ?? 30)));

  const [chRes, issueCounts, mapCounts, sessionsRes] = await Promise.all([
    clickhouse.query({
      query: `
        SELECT
          release,
          count() AS error_events,
          uniqExact(issue_id) AS unique_issues,
          uniqExactIf(user_id, user_id != '') AS affected_users,
          uniqExactIf(session_id, session_id != '') AS errored_sessions,
          min(timestamp) AS first_seen,
          max(timestamp) AS last_seen
        FROM error_events
        WHERE site_id = {siteId:UInt16}
          AND release != ''
          AND timestamp >= now('UTC') - INTERVAL {days:UInt16} DAY
        GROUP BY release
        ORDER BY last_seen DESC
        LIMIT 50
      `,
      query_params: { siteId, days },
      format: "JSONEachRow",
    }),
    sql<{ release: string; new_issues: string; regressed_issues: string }[]>`
      SELECT
        COALESCE(first_release, last_release) AS release,
        COUNT(*) FILTER (WHERE first_release IS NOT NULL)::text AS new_issues,
        COUNT(*) FILTER (WHERE status = 'regressed')::text AS regressed_issues
      FROM error_issues
      WHERE site_id = ${siteId} AND merged_into IS NULL AND (first_release IS NOT NULL OR last_release IS NOT NULL)
      GROUP BY COALESCE(first_release, last_release)
    `,
    sql<{ release: string; map_count: string; total_bytes: string }[]>`
      SELECT release, COUNT(*)::text AS map_count, COALESCE(SUM(size_bytes), 0)::text AS total_bytes
      FROM release_sourcemaps
      WHERE site_id = ${siteId}
      GROUP BY release
    `,
    clickhouse.query({
      query: `
        SELECT uniqExact(session_id) AS total_sessions
        FROM events
        WHERE site_id = {siteId:UInt16}
          AND timestamp >= now('UTC') - INTERVAL {days:UInt16} DAY
      `,
      query_params: { siteId, days },
      format: "JSONEachRow",
    }),
  ]);

  const chRows = await chRes.json<{
    release: string;
    error_events: string;
    unique_issues: string;
    affected_users: string;
    errored_sessions: string;
    first_seen: string;
    last_seen: string;
  }>();
  const totalSessions = Number((await sessionsRes.json<{ total_sessions?: string }>())[0]?.total_sessions ?? 0);

  const issueMap = new Map(
    issueCounts.map(r => [r.release, { new_issues: Number(r.new_issues), regressed_issues: Number(r.regressed_issues) }])
  );
  const smMap = new Map(
    mapCounts.map(r => [r.release, { map_count: Number(r.map_count), total_bytes: Number(r.total_bytes) }])
  );

  // Also include releases that only have sourcemaps uploaded
  const allReleaseKeys = new Set<string>([...chRows.map(r => r.release), ...smMap.keys()]);
  const chByRel = new Map(chRows.map(r => [r.release, r]));

  const data = Array.from(allReleaseKeys).map(release => {
    const ch = chByRel.get(release);
    const iss = issueMap.get(release);
    const sm = smMap.get(release);
    const erroredSessions = Number(ch?.errored_sessions ?? 0);
    const affectedUsers = Number(ch?.affected_users ?? 0);
    const crashFreePct =
      totalSessions > 0
        ? Math.max(0, Math.min(100, Math.round(((totalSessions - Math.max(erroredSessions, affectedUsers)) / totalSessions) * 1000) / 10))
        : 100;

    return {
      release,
      error_events: Number(ch?.error_events ?? 0),
      unique_issues: Number(ch?.unique_issues ?? 0),
      new_issues: iss?.new_issues ?? 0,
      regressed_issues: iss?.regressed_issues ?? 0,
      affected_users: affectedUsers,
      crash_free_pct: crashFreePct,
      sourcemap_count: sm?.map_count ?? 0,
      sourcemap_bytes: sm?.total_bytes ?? 0,
      first_seen: ch?.first_seen ?? null,
      last_seen: ch?.last_seen ?? null,
    };
  });

  data.sort((a, b) => Date.parse(b.last_seen ?? "1970-01-01") - Date.parse(a.last_seen ?? "1970-01-01"));

  return reply.send({ data });
}

export async function listReleaseSourceMaps(
  request: FastifyRequest<{ Params: { siteId: string; release: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const release = decodeURIComponent(request.params.release);

  const rows = await sql<{ id: string; release: string; url_prefix: string; size_bytes: number; created_at: string }[]>`
    SELECT id, release, url_prefix, size_bytes, created_at
    FROM release_sourcemaps
    WHERE site_id = ${siteId} AND release = ${release}
    ORDER BY url_prefix ASC
  `;

  return reply.send({ data: rows });
}

const uploadSourceMapSchema = z.object({
  url_prefix: z.string().min(1).max(400),
  map: z.union([z.string().min(2), z.record(z.any())]),
});

export async function uploadReleaseSourceMap(
  request: FastifyRequest<{ Params: { siteId: string; release: string }; Body: unknown }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const release = decodeURIComponent(request.params.release).slice(0, 160);

  // Allow either standard authenticated site user OR CI shared ingest key / Rybbit API key
  if (!request.user && !request.apiKeyOrganizationId) {
    const authHeader = typeof request.headers.authorization === "string" ? request.headers.authorization : "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const key =
      bearer || (typeof request.headers["x-rybbit-api-key"] === "string" ? request.headers["x-rybbit-api-key"].trim() : "");
    const shared = [process.env.SENTRY_INGEST_KEY?.trim(), process.env.AI_OTEL_INGEST_KEY?.trim()].filter(
      (k): k is string => Boolean(k)
    );
    const okShared = key && shared.some(s => timingSafeStringEqual(key, s));
    if (!okShared) {
      const syntheticReq = { ...request, headers: { ...request.headers, authorization: `Bearer ${key}` } } as FastifyRequest;
      const checked = key ? await checkApiKey(syntheticReq, { siteId }) : { valid: false };
      if (!checked.valid) {
        return reply.status(401).send({ error: "Unauthorized sourcemap upload" });
      }
    }
  }

  const parsed = uploadSourceMapSchema.safeParse(request.body);
  if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

  const mapJson = typeof parsed.data.map === "string" ? parsed.data.map : JSON.stringify(parsed.data.map);
  if (Buffer.byteLength(mapJson, "utf8") > 25 * 1024 * 1024) {
    return reply.status(413).send({ error: "Source map exceeds 25 MB limit" });
  }
  if (!decodeSourceMap(mapJson)) {
    return reply.status(400).send({ error: "Invalid Source Map v3 JSON (missing version: 3 or mappings)" });
  }

  const id = randomUUID();
  const sizeBytes = Buffer.byteLength(mapJson, "utf8");
  const rows = await sql<{ id: string; release: string; url_prefix: string; size_bytes: number; created_at: string }[]>`
    INSERT INTO release_sourcemaps (id, site_id, release, url_prefix, map_json, size_bytes)
    VALUES (${id}, ${siteId}, ${release}, ${parsed.data.url_prefix.trim()}, ${mapJson}, ${sizeBytes})
    ON CONFLICT (site_id, release, url_prefix) DO UPDATE
      SET map_json = EXCLUDED.map_json, size_bytes = EXCLUDED.size_bytes, created_at = NOW()
    RETURNING id, release, url_prefix, size_bytes, created_at
  `;

  invalidateSourceMapCache(siteId, release);
  return reply.status(201).send({ data: rows[0] });
}

export async function deleteReleaseSourceMap(
  request: FastifyRequest<{ Params: { siteId: string; release: string; mapId: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const release = decodeURIComponent(request.params.release);
  const deleted = await sql`
    DELETE FROM release_sourcemaps
    WHERE site_id = ${siteId} AND release = ${release} AND id = ${request.params.mapId}
    RETURNING id
  `;
  invalidateSourceMapCache(siteId, release);
  if (!deleted.length) return reply.status(404).send({ error: "Source map not found" });
  return reply.send({ success: true });
}
