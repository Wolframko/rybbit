import { clickhouse } from "../../db/clickhouse/clickhouse.js";
import { createServiceLogger } from "../../lib/logger/logger.js";
import { EVENTS_INSERT_SETTINGS } from "../tracker/utils.js";
import type { AiObservationRow } from "./otlpParser.js";

const AI_BATCH_SIZE = 500;
const AI_FLUSH_INTERVAL_MS = 1000;
const AI_QUEUE_MAX = 50_000;

class AiObservationQueue {
  private queue: AiObservationRow[] = [];
  private processing = false;
  private logger = createServiceLogger("ai-observation-queue");
  private timer: NodeJS.Timeout;

  constructor() {
    this.timer = setInterval(() => {
      void this.processQueue();
    }, AI_FLUSH_INTERVAL_MS);
    this.timer.unref?.();
  }

  add(rows: AiObservationRow[]): number {
    if (rows.length === 0) return 0;
    const room = Math.max(0, AI_QUEUE_MAX - this.queue.length);
    if (room === 0) {
      this.logger.warn({ dropped: rows.length }, "AI observation queue full; dropping batch");
      return 0;
    }
    const accepted = rows.length <= room ? rows : rows.slice(0, room);
    this.queue.push(...accepted);
    if (this.queue.length >= AI_BATCH_SIZE) {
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

    const batch = this.queue.splice(0, AI_BATCH_SIZE);
    try {
      await clickhouse.insert({
        table: "ai_observations",
        values: batch,
        format: "JSONEachRow",
        clickhouse_settings: EVENTS_INSERT_SETTINGS,
      });
    } catch (error) {
      this.logger.error({ err: error, count: batch.length }, "Failed to insert AI observations batch");
    } finally {
      this.processing = false;
    }
  }
}

export const aiObservationQueue = new AiObservationQueue();
