import { randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { clickhouse } from "../../db/clickhouse/clickhouse.js";
import { sql } from "../../db/postgres/postgres.js";
import { runMonitorCheck, type UptimeMonitorRow } from "../../services/uptime/uptimeService.js";

const monitorSchema = z.object({
  name: z.string().min(1).max(160),
  url: z
    .string()
    .min(1)
    .max(500)
    .refine(u => /^https?:\/\//i.test(u), "URL must start with http:// or https://"),
  method: z.enum(["GET", "HEAD", "POST"]).optional().default("GET"),
  interval_seconds: z.number().int().min(15).max(3600).optional().default(60),
  timeout_ms: z.number().int().min(1000).max(30_000).optional().default(10_000),
  expected_status: z.string().min(3).max(40).optional().default("200-299"),
  expected_body: z.string().max(300).nullable().optional(),
  headers: z.record(z.string()).optional().default({}),
  enabled: z.boolean().optional().default(true),
});

export async function listUptimeMonitors(
  request: FastifyRequest<{ Params: { siteId: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const monitors = await sql<UptimeMonitorRow[]>`
    SELECT * FROM uptime_monitors WHERE site_id = ${siteId} ORDER BY created_at ASC
  `;
  if (monitors.length === 0) return reply.send({ data: [] });

  const [statsRes, recentRes] = await Promise.all([
    clickhouse.query({
      query: `
        SELECT
          monitor_id,
          countIf(timestamp >= now('UTC') - INTERVAL 24 HOUR) AS checks_24h,
          countIf(status = 'up' AND timestamp >= now('UTC') - INTERVAL 24 HOUR) AS up_24h,
          count() AS checks_7d,
          countIf(status = 'up') AS up_7d,
          round(avgIf(response_time_ms, timestamp >= now('UTC') - INTERVAL 24 HOUR), 1) AS avg_ms_24h,
          round(quantileIf(0.95)(response_time_ms, timestamp >= now('UTC') - INTERVAL 24 HOUR), 1) AS p95_ms_24h
        FROM uptime_checks
        WHERE site_id = {siteId:UInt16} AND timestamp >= now('UTC') - INTERVAL 7 DAY
        GROUP BY monitor_id
      `,
      query_params: { siteId },
      format: "JSONEachRow",
    }),
    clickhouse.query({
      query: `
        SELECT monitor_id, timestamp, status, status_code, response_time_ms, error_message
        FROM (
          SELECT
            monitor_id, timestamp, status, status_code, response_time_ms, error_message,
            row_number() OVER (PARTITION BY monitor_id ORDER BY timestamp DESC) AS rn
          FROM uptime_checks
          WHERE site_id = {siteId:UInt16} AND timestamp >= now('UTC') - INTERVAL 24 HOUR
        )
        WHERE rn <= 40
        ORDER BY monitor_id, timestamp ASC
      `,
      query_params: { siteId },
      format: "JSONEachRow",
    }),
  ]);

  const statsRows = await statsRes.json<Record<string, string | number>>();
  const recentRows = await recentRes.json<{
    monitor_id: string;
    timestamp: string;
    status: "up" | "down";
    status_code: number | null;
    response_time_ms: number;
    error_message: string;
  }>();

  const statsByMon = new Map(statsRows.map(r => [String(r.monitor_id), r]));
  const recentByMon = new Map<string, typeof recentRows>();
  for (const r of recentRows) {
    const arr = recentByMon.get(r.monitor_id) ?? [];
    arr.push(r);
    recentByMon.set(r.monitor_id, arr);
  }

  const data = monitors.map(m => {
    const st = statsByMon.get(m.id);
    const c24 = Number(st?.checks_24h ?? 0);
    const u24 = Number(st?.up_24h ?? 0);
    const c7 = Number(st?.checks_7d ?? 0);
    const u7 = Number(st?.up_7d ?? 0);
    return {
      ...m,
      headers: Object.keys(m.headers ?? {}).length > 0 ? { _redacted: `${Object.keys(m.headers).length} headers` } : {},
      uptime_24h_pct: c24 > 0 ? Math.round((u24 / c24) * 10000) / 100 : null,
      uptime_7d_pct: c7 > 0 ? Math.round((u7 / c7) * 10000) / 100 : null,
      avg_ms_24h: c24 > 0 && Number.isFinite(Number(st?.avg_ms_24h)) ? Number(st?.avg_ms_24h) : null,
      p95_ms_24h: c24 > 0 && Number.isFinite(Number(st?.p95_ms_24h)) ? Number(st?.p95_ms_24h) : null,
      recent_checks: recentByMon.get(m.id) ?? [],
    };
  });

  return reply.send({ data });
}

export async function createUptimeMonitor(
  request: FastifyRequest<{ Params: { siteId: string }; Body: unknown }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const parsed = monitorSchema.safeParse(request.body);
  if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

  const id = randomUUID();
  const d = parsed.data;
  const rows = await sql<UptimeMonitorRow[]>`
    INSERT INTO uptime_monitors (
      id, site_id, name, url, method, interval_seconds, timeout_ms, expected_status, expected_body, headers, enabled
    )
    VALUES (
      ${id}, ${siteId}, ${d.name}, ${d.url}, ${d.method}, ${d.interval_seconds},
      ${d.timeout_ms}, ${d.expected_status}, ${d.expected_body ?? null}, ${JSON.stringify(d.headers)}::jsonb, ${d.enabled}
    )
    RETURNING *
  `;
  // Trigger initial check asynchronously
  if (d.enabled) {
    void runMonitorCheck(rows[0]).catch(() => {});
  }
  return reply.status(201).send({ data: rows[0] });
}

export async function updateUptimeMonitor(
  request: FastifyRequest<{ Params: { siteId: string; monitorId: string }; Body: unknown }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const monitorId = request.params.monitorId;
  const parsed = monitorSchema.partial().safeParse(request.body);
  if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

  const existing = await sql<UptimeMonitorRow[]>`
    SELECT * FROM uptime_monitors WHERE id = ${monitorId} AND site_id = ${siteId}
  `;
  if (!existing[0]) return reply.status(404).send({ error: "Monitor not found" });

  const prev = existing[0];
  const d = parsed.data;
  const rows = await sql<UptimeMonitorRow[]>`
    UPDATE uptime_monitors
    SET
      name = ${d.name ?? prev.name},
      url = ${d.url ?? prev.url},
      method = ${d.method ?? prev.method},
      interval_seconds = ${d.interval_seconds ?? prev.interval_seconds},
      timeout_ms = ${d.timeout_ms ?? prev.timeout_ms},
      expected_status = ${d.expected_status ?? prev.expected_status},
      expected_body = ${d.expected_body !== undefined ? d.expected_body : prev.expected_body},
      headers = ${JSON.stringify(d.headers ?? prev.headers)}::jsonb,
      enabled = ${d.enabled ?? prev.enabled},
      updated_at = NOW()
    WHERE id = ${monitorId} AND site_id = ${siteId}
    RETURNING *
  `;
  return reply.send({ data: rows[0] });
}

export async function deleteUptimeMonitor(
  request: FastifyRequest<{ Params: { siteId: string; monitorId: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const deleted = await sql`
    DELETE FROM uptime_monitors WHERE id = ${request.params.monitorId} AND site_id = ${siteId} RETURNING id
  `;
  if (!deleted.length) return reply.status(404).send({ error: "Monitor not found" });
  return reply.send({ success: true });
}

export async function checkUptimeMonitorNow(
  request: FastifyRequest<{ Params: { siteId: string; monitorId: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const rows = await sql<UptimeMonitorRow[]>`
    SELECT * FROM uptime_monitors WHERE id = ${request.params.monitorId} AND site_id = ${siteId}
  `;
  if (!rows[0]) return reply.status(404).send({ error: "Monitor not found" });
  const result = await runMonitorCheck(rows[0]);
  return reply.send({ data: result });
}

export async function getUptimeMonitorHistory(
  request: FastifyRequest<{ Params: { siteId: string; monitorId: string }; Querystring: { hours?: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const hours = Math.min(720, Math.max(1, Number(request.query.hours ?? 24)));
  const res = await clickhouse.query({
    query: `
      SELECT timestamp, status, status_code, response_time_ms, error_message
      FROM uptime_checks
      WHERE site_id = {siteId:UInt16}
        AND monitor_id = {monitorId:String}
        AND timestamp >= now('UTC') - INTERVAL {hours:UInt16} HOUR
      ORDER BY timestamp DESC
      LIMIT 500
    `,
    query_params: { siteId, monitorId: request.params.monitorId, hours },
    format: "JSONEachRow",
  });
  return reply.send({ data: await res.json() });
}
