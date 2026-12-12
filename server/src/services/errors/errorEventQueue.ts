import { clickhouse } from "../../db/clickhouse/clickhouse.js";
import { createServiceLogger } from "../../lib/logger/logger.js";
import { EVENTS_INSERT_SETTINGS } from "../tracker/utils.js";

export interface ErrorEventRow {
  site_id: number;
  event_id: string;
  issue_id: string;
  fingerprint_hash: string;
  timestamp: string;
  level: string;
  platform: string;
  service: string;
  environment: string;
  release: string;
  type: string;
  value: string;
  title: string;
  culprit: string;
  route: string;
  http_method: string;
  http_status: number | null;
  user_id: string;
  session_id: string;
  trace_id: string;
  request_id: string;
  tags: string;
  contexts: string;
  extra: string;
  breadcrumbs: string;
  frames: string;
  request: string;
  sdk_name: string;
  sdk_version: string;
}

export interface UptimeCheckRow {
  site_id: number;
  monitor_id: string;
  timestamp: string;
  status: "up" | "down";
  status_code: number | null;
  response_time_ms: number;
  error_message: string;
}

const BATCH_SIZE = 250;
const FLUSH_INTERVAL_MS = 1000;
const QUEUE_MAX = 50_000;

class BatchClickhouseQueue<T> {
  private queue: T[] = [];
  private processing = false;
  private logger;
  private timer: NodeJS.Timeout;

  constructor(private readonly table: string) {
    this.logger = createServiceLogger(`${table}-queue`);
    this.timer = setInterval(() => {
      void this.processQueue();
    }, FLUSH_INTERVAL_MS);
    this.timer.unref?.();
  }

  add(rows: T[]): number {
    if (rows.length === 0) return 0;
    const room = Math.max(0, QUEUE_MAX - this.queue.length);
    if (room === 0) {
      this.logger.warn({ dropped: rows.length }, `${this.table} queue full; dropping batch`);
      return 0;
    }
    const accepted = rows.length <= room ? rows : rows.slice(0, room);
    this.queue.push(...accepted);
    if (this.queue.length >= BATCH_SIZE) {
      void this.processQueue();
    }
    return accepted.length;
  }

  async drain(): Promise<void> {
    while (this.processing || this.queue.length > 0) {
      if (this.processing) {
        await new Promise(resolve => setTimeout(resolve, 50));
      } else {
        await this.processQueue();
      }
    }
  }

  private async processQueue(): Promise<void> {
    if (this.processing || this.queue.length === 0) return;
    this.processing = true;
    const batch = this.queue.splice(0, BATCH_SIZE);
    try {
      await clickhouse.insert({
        table: this.table,
        values: batch,
        format: "JSONEachRow",
        clickhouse_settings: EVENTS_INSERT_SETTINGS,
      });
    } catch (error) {
      this.logger.error({ err: error, count: batch.length }, `Failed to insert ${this.table} batch`);
    } finally {
      this.processing = false;
    }
  }
}

export const errorEventQueue = new BatchClickhouseQueue<ErrorEventRow>("error_events");
export const uptimeCheckQueue = new BatchClickhouseQueue<UptimeCheckRow>("uptime_checks");
