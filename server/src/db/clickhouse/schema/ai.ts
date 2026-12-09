import {
  clickhouseInitLogger as logger,
  ensureUtcTimeColumns,
  execClickhouseInitStep,
  getTableColumns,
} from "../initUtils.js";
import { UTC_TIME_COLUMNS } from "../timeColumns.js";

type ColumnDefinition = {
  name: string;
  definition: string;
};

const AI_OBSERVATIONS_COLUMNS_TO_ENSURE: ColumnDefinition[] = [
  { name: "ttft_ms", definition: "ttft_ms Nullable(Float64)" },
  { name: "prefill_ms", definition: "prefill_ms Nullable(Float64)" },
  { name: "decode_ms", definition: "decode_ms Nullable(Float64)" },
  { name: "guardrails_ms", definition: "guardrails_ms Nullable(Float64)" },
  { name: "overhead_ms", definition: "overhead_ms Nullable(Float64)" },
  { name: "queue_ms", definition: "queue_ms Nullable(Float64)" },
  { name: "prefill_tok_s", definition: "prefill_tok_s Nullable(Float64)" },
  { name: "decode_tok_s", definition: "decode_tok_s Nullable(Float64)" },
  { name: "draft_tokens", definition: "draft_tokens UInt64 DEFAULT 0" },
  { name: "draft_accepted_tokens", definition: "draft_accepted_tokens UInt64 DEFAULT 0" },
  { name: "cost_usd", definition: "cost_usd Float64 DEFAULT 0" },
  { name: "http_status", definition: "http_status Nullable(UInt16)" },
  { name: "attempts", definition: "attempts UInt16 DEFAULT 1" },
  { name: "finish_reason", definition: "finish_reason LowCardinality(String) DEFAULT ''" },
];

async function ensureAiObservationsColumns() {
  const existingColumns = await getTableColumns("ai_observations");
  const missingColumns = AI_OBSERVATIONS_COLUMNS_TO_ENSURE.filter(col => !existingColumns.has(col.name));

  if (missingColumns.length === 0) {
    logger.debug("ai_observations table columns are up to date");
    return;
  }

  logger.info(
    { missingColumns: missingColumns.map(col => col.name) },
    "Adding missing ai_observations table columns"
  );

  await execClickhouseInitStep(
    "add missing ai_observations columns",
    `
      ALTER TABLE ai_observations
        ${missingColumns.map(col => `ADD COLUMN IF NOT EXISTS ${col.definition}`).join(",\n        ")}
      `,
    { lockAcquireTimeoutSeconds: 15 }
  );
}

export async function initializeAiTables() {
  await execClickhouseInitStep(
    "create ai_observations table",
    `
      CREATE TABLE IF NOT EXISTS ai_observations (
        site_id UInt16,
        trace_id String,
        span_id String,
        parent_span_id String DEFAULT '',
        name String,
        observation_type LowCardinality(String) DEFAULT 'span',
        service_name LowCardinality(String) DEFAULT '',
        environment LowCardinality(String) DEFAULT '',
        release LowCardinality(String) DEFAULT '',
        session_id String DEFAULT '',
        user_id String DEFAULT '',
        trace_name String DEFAULT '',
        tags Array(String) DEFAULT [],
        start_time DateTime64(3, 'UTC'),
        end_time DateTime64(3, 'UTC'),
        duration_ms Float64 DEFAULT 0,
        ttft_ms Nullable(Float64),
        prefill_ms Nullable(Float64),
        decode_ms Nullable(Float64),
        guardrails_ms Nullable(Float64),
        overhead_ms Nullable(Float64),
        queue_ms Nullable(Float64),
        prefill_tok_s Nullable(Float64),
        decode_tok_s Nullable(Float64),
        provider LowCardinality(String) DEFAULT '',
        model LowCardinality(String) DEFAULT '',
        account String DEFAULT '',
        input_tokens UInt64 DEFAULT 0,
        output_tokens UInt64 DEFAULT 0,
        cache_read_tokens UInt64 DEFAULT 0,
        cache_write_tokens UInt64 DEFAULT 0,
        reasoning_tokens UInt64 DEFAULT 0,
        total_tokens UInt64 DEFAULT 0,
        draft_tokens UInt64 DEFAULT 0,
        draft_accepted_tokens UInt64 DEFAULT 0,
        cost_usd Float64 DEFAULT 0,
        status_code LowCardinality(String) DEFAULT 'ok',
        status_message String DEFAULT '',
        http_status Nullable(UInt16),
        attempts UInt16 DEFAULT 1,
        finish_reason LowCardinality(String) DEFAULT '',
        input String DEFAULT '',
        output String DEFAULT '',
        metadata String DEFAULT '{}'
      )
      ENGINE = MergeTree()
      PARTITION BY toYYYYMM(start_time)
      ORDER BY (site_id, start_time, trace_id, span_id)
      `
  );

  await ensureAiObservationsColumns();
  await ensureUtcTimeColumns("ai_observations", UTC_TIME_COLUMNS.ai_observations);
}
