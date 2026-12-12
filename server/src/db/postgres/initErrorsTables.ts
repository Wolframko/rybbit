import { sql } from "drizzle-orm";
import { logger } from "../../lib/logger/logger.js";
import { db } from "./postgres.js";

export async function initializeErrorTrackingPostgresTables(): Promise<void> {
  logger.info("Initializing error tracking, releases, alerts, and uptime Postgres tables...");

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS site_sentry_keys (
      site_id INTEGER PRIMARY KEY NOT NULL,
      public_key TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS error_issue_counters (
      site_id INTEGER PRIMARY KEY NOT NULL,
      last_seq INTEGER NOT NULL DEFAULT 0
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS error_issues (
      id TEXT PRIMARY KEY NOT NULL,
      site_id INTEGER NOT NULL,
      short_id TEXT NOT NULL,
      fingerprint_hash TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      title TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'Error',
      value TEXT NOT NULL DEFAULT '',
      culprit TEXT NOT NULL DEFAULT '',
      level TEXT NOT NULL DEFAULT 'error',
      platform TEXT NOT NULL DEFAULT '',
      service TEXT NOT NULL DEFAULT '',
      environment TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'unresolved',
      resolved_in_release TEXT,
      first_release TEXT,
      last_release TEXT,
      first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      event_count BIGINT NOT NULL DEFAULT 1,
      merged_into TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (site_id, fingerprint_hash)
    )
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS error_issues_site_status_seen_idx
    ON error_issues (site_id, status, last_seen DESC)
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS error_issues_site_short_id_idx
    ON error_issues (site_id, short_id)
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS release_sourcemaps (
      id TEXT PRIMARY KEY NOT NULL,
      site_id INTEGER NOT NULL,
      release TEXT NOT NULL,
      url_prefix TEXT NOT NULL,
      map_json TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (site_id, release, url_prefix)
    )
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS release_sourcemaps_site_release_idx
    ON release_sourcemaps (site_id, release)
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS alert_rules (
      id TEXT PRIMARY KEY NOT NULL,
      site_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      channel TEXT NOT NULL,
      config JSONB NOT NULL DEFAULT '{}'::jsonb,
      last_triggered_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS alert_rules_site_enabled_idx
    ON alert_rules (site_id, enabled)
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS alert_deliveries (
      id TEXT PRIMARY KEY NOT NULL,
      rule_id TEXT NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
      site_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      summary TEXT NOT NULL,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      error_message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS alert_deliveries_site_created_idx
    ON alert_deliveries (site_id, created_at DESC)
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS uptime_monitors (
      id TEXT PRIMARY KEY NOT NULL,
      site_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      method TEXT NOT NULL DEFAULT 'GET',
      interval_seconds INTEGER NOT NULL DEFAULT 60,
      timeout_ms INTEGER NOT NULL DEFAULT 10000,
      expected_status TEXT NOT NULL DEFAULT '200-299',
      expected_body TEXT,
      headers JSONB NOT NULL DEFAULT '{}'::jsonb,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      last_status TEXT,
      last_status_code INTEGER,
      last_latency_ms INTEGER,
      last_error TEXT,
      last_checked_at TIMESTAMPTZ,
      last_changed_at TIMESTAMPTZ,
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS uptime_monitors_site_idx
    ON uptime_monitors (site_id, created_at DESC)
  `);
}
