import { ensureUtcTimeColumns, execClickhouseInitStep } from "../initUtils.js";
import { UTC_TIME_COLUMNS } from "../timeColumns.js";

export async function initializeErrorTables() {
  await execClickhouseInitStep(
    "create error_events table",
    `
      CREATE TABLE IF NOT EXISTS error_events (
        site_id UInt16,
        event_id String,
        issue_id String,
        fingerprint_hash String,
        timestamp DateTime64(3, 'UTC'),
        level LowCardinality(String) DEFAULT 'error',
        platform LowCardinality(String) DEFAULT '',
        service LowCardinality(String) DEFAULT '',
        environment LowCardinality(String) DEFAULT '',
        release LowCardinality(String) DEFAULT '',
        type String DEFAULT 'Error',
        value String DEFAULT '',
        title String DEFAULT '',
        culprit String DEFAULT '',
        route String DEFAULT '',
        http_method LowCardinality(String) DEFAULT '',
        http_status Nullable(UInt16),
        user_id String DEFAULT '',
        session_id String DEFAULT '',
        trace_id String DEFAULT '',
        request_id String DEFAULT '',
        tags String DEFAULT '{}',
        contexts String DEFAULT '{}',
        extra String DEFAULT '{}',
        breadcrumbs String DEFAULT '[]',
        frames String DEFAULT '[]',
        request String DEFAULT '{}',
        sdk_name LowCardinality(String) DEFAULT '',
        sdk_version String DEFAULT ''
      )
      ENGINE = MergeTree()
      PARTITION BY toYYYYMM(timestamp)
      ORDER BY (site_id, timestamp, issue_id, event_id)
    `
  );

  await ensureUtcTimeColumns("error_events", UTC_TIME_COLUMNS.error_events);

  await execClickhouseInitStep(
    "create uptime_checks table",
    `
      CREATE TABLE IF NOT EXISTS uptime_checks (
        site_id UInt16,
        monitor_id String,
        timestamp DateTime64(3, 'UTC'),
        status LowCardinality(String),
        status_code Nullable(UInt16),
        response_time_ms Float64 DEFAULT 0,
        error_message String DEFAULT ''
      )
      ENGINE = MergeTree()
      PARTITION BY toYYYYMM(timestamp)
      ORDER BY (site_id, monitor_id, timestamp)
    `
  );

  await ensureUtcTimeColumns("uptime_checks", UTC_TIME_COLUMNS.uptime_checks);
}
