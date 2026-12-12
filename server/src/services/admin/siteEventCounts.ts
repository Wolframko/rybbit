import { clickhouse } from "../../db/clickhouse/clickhouse.js";
import { IS_CLOUD } from "../../lib/const.js";

interface SiteEvents {
  site_id: string | number;
  day: string | number;
  month: string | number;
}

// Only cloud deployments maintain hourly aggregates. Compute both windows in one pass with a common UTC bound.
export async function siteEventCounts() {
  const source = IS_CLOUD ? "hourly_events_by_site_mv_target" : "events";
  const time = IS_CLOUD ? "event_hour" : "timestamp";
  const day = IS_CLOUD
    ? "sumIf(event_count, event_hour >= end_time - INTERVAL 24 HOUR)"
    : "countIf(timestamp >= end_time - INTERVAL 24 HOUR)";
  const result = await clickhouse.query({
    query: `
      WITH now('UTC') AS end_time
      SELECT site_id, ${day} AS day, ${IS_CLOUD ? "sum(event_count)" : "count()"} AS month
      FROM ${source}
      WHERE ${time} >= end_time - INTERVAL 30 DAY AND ${time} < end_time
      GROUP BY site_id`,
    format: "JSONEachRow",
  });
  const rows = await result.json<SiteEvents>();
  return new Map(rows.map(row => [Number(row.site_id), { day: Number(row.day), month: Number(row.month) }]));
}
