import { afterEach, describe, expect, it, vi } from "vitest";
import { probeMonitor, statusMatchesExpected, type UptimeMonitorRow } from "./uptimeService.js";

const baseMonitor: UptimeMonitorRow = {
  id: "mon-1",
  site_id: 1,
  name: "Octopus Ready",
  url: "http://127.0.0.1:3100/ready",
  method: "GET",
  interval_seconds: 60,
  timeout_ms: 5000,
  expected_status: "200-299",
  expected_body: "ready",
  headers: {},
  enabled: true,
  last_status: null,
  last_status_code: null,
  last_latency_ms: null,
  last_error: null,
  last_checked_at: null,
  last_changed_at: null,
  consecutive_failures: 0,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

describe("uptimeService", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("matches single codes, ranges, and comma-separated status specs", () => {
    expect(statusMatchesExpected(200, "200-299")).toBe(true);
    expect(statusMatchesExpected(204, "200,204")).toBe(true);
    expect(statusMatchesExpected(503, "200-299")).toBe(false);
    expect(statusMatchesExpected(401, "200-299,401")).toBe(true);
  });

  it("reports up when status and expected body match, and down on mismatch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(new Response("ready", { status: 200 })).mockResolvedValueOnce(new Response("starting", { status: 200 }))
    );

    const up = await probeMonitor(baseMonitor);
    expect(up.status).toBe("up");
    expect(up.statusCode).toBe(200);

    const mismatch = await probeMonitor(baseMonitor);
    expect(mismatch.status).toBe("down");
    expect(mismatch.error).toContain("missing expected text");
  });
});
