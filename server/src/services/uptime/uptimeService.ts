import { sql } from "../../db/postgres/postgres.js";
import { createServiceLogger } from "../../lib/logger/logger.js";
import { alertService } from "../alerts/alertService.js";
import { uptimeCheckQueue } from "../errors/errorEventQueue.js";

const logger = createServiceLogger("uptime-service");

export interface UptimeMonitorRow {
  id: string;
  site_id: number;
  name: string;
  url: string;
  method: string;
  interval_seconds: number;
  timeout_ms: number;
  expected_status: string;
  expected_body: string | null;
  headers: Record<string, string>;
  enabled: boolean;
  last_status: string | null;
  last_status_code: number | null;
  last_latency_ms: number | null;
  last_error: string | null;
  last_checked_at: string | null;
  last_changed_at: string | null;
  consecutive_failures: number;
  created_at: string;
  updated_at: string;
}

export function statusMatchesExpected(status: number, spec: string): boolean {
  const parts = (spec || "200-299")
    .split(",")
    .map(p => p.trim())
    .filter(Boolean);
  for (const part of parts) {
    const range = /^(\d{3})-(\d{3})$/.exec(part);
    if (range) {
      const lo = Number(range[1]);
      const hi = Number(range[2]);
      if (status >= lo && status <= hi) return true;
    } else if (/^\d{3}$/.test(part) && status === Number(part)) {
      return true;
    }
  }
  return false;
}

export interface CheckResult {
  status: "up" | "down";
  statusCode: number | null;
  latencyMs: number;
  error: string;
}

export async function probeMonitor(monitor: UptimeMonitorRow): Promise<CheckResult> {
  const started = performance.now();
  const method = ["GET", "HEAD", "POST"].includes((monitor.method || "GET").toUpperCase())
    ? monitor.method.toUpperCase()
    : "GET";
  const timeoutMs = Math.min(30_000, Math.max(1000, Number(monitor.timeout_ms || 10_000)));
  const headers: Record<string, string> = { "user-agent": "Rybbit-Uptime/1.0" };
  if (monitor.headers && typeof monitor.headers === "object") {
    for (const [k, v] of Object.entries(monitor.headers)) {
      if (typeof v === "string") headers[k] = v;
    }
  }

  try {
    const res = await fetch(monitor.url, {
      method,
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Math.round(performance.now() - started);
    const statusOk = statusMatchesExpected(res.status, monitor.expected_status);

    let bodyOk = true;
    let bodyErr = "";
    if (statusOk && monitor.expected_body && monitor.expected_body.trim() && method !== "HEAD") {
      const text = (await res.text()).slice(0, 200_000);
      if (!text.includes(monitor.expected_body)) {
        bodyOk = false;
        bodyErr = `Response body missing expected text "${monitor.expected_body.slice(0, 60)}"`;
      }
    } else {
      await res.body?.cancel().catch(() => {});
    }

    if (statusOk && bodyOk) {
      return { status: "up", statusCode: res.status, latencyMs, error: "" };
    }
    return {
      status: "down",
      statusCode: res.status,
      latencyMs,
      error: bodyErr || `Unexpected HTTP ${res.status} (expected ${monitor.expected_status})`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { status: "down", statusCode: null, latencyMs, error: msg.slice(0, 400) };
  }
}

export async function runMonitorCheck(monitor: UptimeMonitorRow): Promise<CheckResult> {
  const result = await probeMonitor(monitor);
  const now = new Date();
  const prevStatus = monitor.last_status;
  const nextConsecutiveFailures = result.status === "down" ? (monitor.consecutive_failures || 0) + 1 : 0;
  const statusChanged = prevStatus !== null && prevStatus !== result.status;

  uptimeCheckQueue.add([
    {
      site_id: monitor.site_id,
      monitor_id: monitor.id,
      timestamp: now.toISOString().replace("T", " ").replace("Z", ""),
      status: result.status,
      status_code: result.statusCode,
      response_time_ms: result.latencyMs,
      error_message: result.error,
    },
  ]);

  await sql`
    UPDATE uptime_monitors
    SET
      last_status = ${result.status},
      last_status_code = ${result.statusCode},
      last_latency_ms = ${result.latencyMs},
      last_error = ${result.error || null},
      last_checked_at = ${now},
      last_changed_at = CASE WHEN ${statusChanged || prevStatus === null} THEN ${now} ELSE last_changed_at END,
      consecutive_failures = ${nextConsecutiveFailures},
      updated_at = ${now}
    WHERE id = ${monitor.id}
  `;

  // Alert on transition into down (on 2nd failure or immediate on 1st if interval >= 60s) or recovery
  const shouldAlertDown = result.status === "down" && (prevStatus === "up" || prevStatus === null) && nextConsecutiveFailures === 1;
  const shouldAlertUp = result.status === "up" && prevStatus === "down";
  if (shouldAlertDown || shouldAlertUp) {
    void alertService.onUptimeChange({
      siteId: monitor.site_id,
      monitorId: monitor.id,
      monitorName: monitor.name,
      url: monitor.url,
      status: result.status,
      statusCode: result.statusCode,
      latencyMs: result.latencyMs,
      error: result.error,
    });
  }

  return result;
}

class UptimeService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, 15_000);
    this.timer.unref?.();
    logger.info("Uptime check scheduler started (15s tick)");
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const due = await sql<UptimeMonitorRow[]>`
        SELECT * FROM uptime_monitors
        WHERE enabled = TRUE
          AND (
            last_checked_at IS NULL
            OR last_checked_at <= NOW() - make_interval(secs => GREATEST(interval_seconds, 15))
          )
        ORDER BY last_checked_at ASC NULLS FIRST
        LIMIT 25
      `;
      await Promise.all(
        due.map(monitor =>
          runMonitorCheck(monitor).catch(err => {
            logger.error({ err, monitorId: monitor.id }, "Uptime check failed unexpectedly");
          })
        )
      );
    } catch (err) {
      logger.error({ err }, "Uptime scheduler tick failed");
    } finally {
      this.running = false;
    }
  }
}

export const uptimeService = new UptimeService();
