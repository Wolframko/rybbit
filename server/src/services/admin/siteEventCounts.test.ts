import { expect, test, vi } from "vitest";
import { siteEventCounts } from "./siteEventCounts.js";

const query = vi.hoisted(() => vi.fn());
vi.mock("../../db/clickhouse/clickhouse.js", () => ({ clickhouse: { query } }));
vi.mock("../../lib/const.js", () => ({ IS_CLOUD: false }));

test("self-hosted admin reports count raw events without cloud tables", async () => {
  query.mockResolvedValueOnce({ json: async () => [{ site_id: "7", day: "24", month: "820" }] });
  expect((await siteEventCounts()).get(7)).toEqual({ day: 24, month: 820 });
  const sql = query.mock.calls[0][0].query;
  expect(sql).toContain("FROM events");
  expect(sql).toContain("countIf(timestamp >= end_time - INTERVAL 24 HOUR)");
  expect(sql).toContain("timestamp >= end_time - INTERVAL 30 DAY AND timestamp < end_time");
  expect(sql).not.toContain("hourly_events_by_site");
});

test("a failed query is not counted as zero traffic", async () => {
  query.mockRejectedValueOnce(new Error("offline"));
  await expect(siteEventCounts()).rejects.toThrow("offline");
});
