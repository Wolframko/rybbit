import { toClickHouseDateTime } from "../../db/clickhouse/dateTime.js";

export type AiObservationType = "agent" | "generation" | "tool" | "span" | "guardrails" | "event";
export type AiStatusCode = "ok" | "warning" | "error";

export interface AiObservationRow {
  site_id: number;
  trace_id: string;
  span_id: string;
  parent_span_id: string;
  name: string;
  observation_type: AiObservationType;
  service_name: string;
  environment: string;
  release: string;
  session_id: string;
  user_id: string;
  trace_name: string;
  tags: string[];
  start_time: string;
  end_time: string;
  duration_ms: number;
  ttft_ms: number | null;
  prefill_ms: number | null;
  decode_ms: number | null;
  guardrails_ms: number | null;
  overhead_ms: number | null;
  queue_ms: number | null;
  prefill_tok_s: number | null;
  decode_tok_s: number | null;
  provider: string;
  model: string;
  account: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  draft_tokens: number;
  draft_accepted_tokens: number;
  cost_usd: number;
  status_code: AiStatusCode;
  status_message: string;
  http_status: number | null;
  attempts: number;
  finish_reason: string;
  input: string;
  output: string;
  metadata: string;
}

const MAX_IO_CHARS = 200_000;
const MAX_META_CHARS = 64_000;

type OtlpAnyValue = {
  stringValue?: string;
  boolValue?: boolean;
  intValue?: string | number;
  doubleValue?: number;
  arrayValue?: { values?: OtlpAnyValue[] };
  kvlistValue?: { values?: OtlpKeyValue[] };
};

type OtlpKeyValue = {
  key?: string;
  value?: OtlpAnyValue;
};

type OtlpSpan = {
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  name?: string;
  startTimeUnixNano?: string | number;
  endTimeUnixNano?: string | number;
  attributes?: OtlpKeyValue[];
  status?: { code?: number | string; message?: string };
};

type OtlpExportTraceServiceRequest = {
  resourceSpans?: Array<{
    resource?: { attributes?: OtlpKeyValue[] };
    scopeSpans?: Array<{
      scope?: { name?: string };
      spans?: OtlpSpan[];
    }>;
  }>;
};

function unwrapAnyValue(val: OtlpAnyValue | undefined): unknown {
  if (!val || typeof val !== "object") return undefined;
  if (val.stringValue !== undefined) return val.stringValue;
  if (val.boolValue !== undefined) return val.boolValue;
  if (val.intValue !== undefined) {
    const parsed = Number(val.intValue);
    return Number.isFinite(parsed) ? parsed : String(val.intValue);
  }
  if (val.doubleValue !== undefined) return Number.isFinite(val.doubleValue) ? val.doubleValue : undefined;
  if (val.arrayValue?.values) return val.arrayValue.values.map(unwrapAnyValue);
  if (val.kvlistValue?.values) {
    const obj: Record<string, unknown> = {};
    for (const kv of val.kvlistValue.values) {
      if (kv.key) obj[kv.key] = unwrapAnyValue(kv.value);
    }
    return obj;
  }
  return undefined;
}

function attrsToMap(attrs: OtlpKeyValue[] | undefined): Record<string, unknown> {
  const map: Record<string, unknown> = {};
  if (!Array.isArray(attrs)) return map;
  for (const item of attrs) {
    if (typeof item?.key === "string") {
      const value = unwrapAnyValue(item.value);
      if (value !== undefined) map[item.key] = value;
    }
  }
  return map;
}

function asString(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}

function asNullableNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const parsed = Number(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asNonNegInt(v: unknown): number {
  const n = asNullableNumber(v);
  if (n === null || n < 0) return 0;
  return Math.min(Math.floor(n), Number.MAX_SAFE_INTEGER);
}

function asNonNegFloat(v: unknown): number | null {
  const n = asNullableNumber(v);
  if (n === null || n < 0) return null;
  return Math.round(n * 1000) / 1000;
}

function asStringArray(v: unknown): string[] {
  if (Array.isArray(v)) {
    return v.map(x => asString(x).trim()).filter(Boolean);
  }
  if (typeof v === "string" && v.trim() !== "") {
    return v
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);
  }
  return [];
}

function cap(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}… [truncated ${text.length - max} chars]`;
}

function serializeIo(value: unknown): string {
  if (value === undefined || value === null) return "";
  const str = typeof value === "string" ? value : JSON.stringify(value) ?? "";
  return cap(str, MAX_IO_CHARS);
}

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string" && value.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function nanosToDateMs(value: string | number | undefined, fallbackMs: number): number {
  if (value === undefined || value === null) return fallbackMs;
  try {
    if (typeof value === "string" && /^\d+$/.test(value)) {
      const ms = Number(BigInt(value) / 1_000_000n);
      return Number.isFinite(ms) && ms > 0 ? ms : fallbackMs;
    }
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return fallbackMs;
    // Detect nanoseconds vs microseconds vs milliseconds
    if (n > 1e16) return Math.floor(n / 1e6);
    if (n > 1e13) return Math.floor(n / 1e3);
    return Math.floor(n);
  } catch {
    return fallbackMs;
  }
}

function normalizeObservationType(raw: string, hasModel: boolean, name: string): AiObservationType {
  const lower = raw.toLowerCase();
  if (lower === "agent" || lower === "chain") return "agent";
  if (lower === "generation" || lower === "llm" || lower === "chat" || lower === "text_completion") return "generation";
  if (lower === "tool" || lower === "execute_tool") return "tool";
  if (lower === "guardrails" || lower === "guardrail") return "guardrails";
  if (lower === "event") return "event";
  if (lower === "span") return "span";
  if (hasModel) return "generation";
  if (name.toLowerCase().includes("guardrails")) return "guardrails";
  return "span";
}

function extractUsage(attrs: Record<string, unknown>): {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  total: number;
} {
  const usageJson = parseJsonObject(attrs["langfuse.observation.usage_details"]);
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let reasoning = 0;

  if (usageJson) {
    cacheRead = asNonNegInt(
      usageJson.cache_read_input_tokens ?? usageJson.input_cached_tokens ?? usageJson.cache_read ?? usageJson.cached_tokens
    );
    cacheWrite = asNonNegInt(usageJson.cache_creation_input_tokens ?? usageJson.cache_write_tokens ?? usageJson.cache_write);
    reasoning = asNonNegInt(usageJson.output_reasoning_tokens ?? usageJson.reasoning_tokens ?? usageJson.reasoning);
    // Langfuse usage_details stores `input` as non-cached input tokens; reconstruct total input tokens.
    const uncachedInput = asNonNegInt(usageJson.input ?? usageJson.prompt_tokens ?? usageJson.input_tokens);
    input = uncachedInput + cacheRead + cacheWrite;
    output = asNonNegInt(usageJson.output ?? usageJson.completion_tokens ?? usageJson.output_tokens);
  }

  // Standard OTel GenAI semantic conventions (override if usage_details was absent)
  if (input === 0) {
    const otelInput = asNonNegInt(attrs["gen_ai.usage.input_tokens"] ?? attrs["gen_ai.usage.prompt_tokens"]);
    const otelCacheRead = asNonNegInt(
      attrs["gen_ai.usage.cache_read.input_tokens"] ?? attrs["gen_ai.usage.cache_read_input_tokens"]
    );
    const otelCacheWrite = asNonNegInt(
      attrs["gen_ai.usage.cache_creation.input_tokens"] ?? attrs["gen_ai.usage.cache_creation_input_tokens"]
    );
    if (cacheRead === 0) cacheRead = otelCacheRead;
    if (cacheWrite === 0) cacheWrite = otelCacheWrite;
    input = otelInput;
  }
  if (output === 0) {
    output = asNonNegInt(attrs["gen_ai.usage.output_tokens"] ?? attrs["gen_ai.usage.completion_tokens"]);
  }
  if (reasoning === 0) {
    reasoning = asNonNegInt(attrs["gen_ai.usage.reasoning_tokens"] ?? attrs["octopus.usage.reasoning_tokens"]);
  }

  const total = asNonNegInt(attrs["gen_ai.usage.total_tokens"]) || input + output;
  return { input, output, cacheRead, cacheWrite, reasoning, total };
}

function buildMetadata(attrs: Record<string, unknown>, scopeName: string): string {
  const meta: Record<string, unknown> = {};
  if (scopeName) meta.scope = scopeName;
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith("langfuse.trace.metadata.")) {
      meta[key.slice("langfuse.trace.metadata.".length)] = value;
    } else if (key.startsWith("langfuse.observation.metadata.")) {
      meta[key.slice("langfuse.observation.metadata.".length)] = value;
    } else if (key === "langfuse.observation.model.parameters") {
      meta.model_parameters = parseJsonObject(value) ?? value;
    } else if (key.startsWith("octopus.")) {
      meta[key] = value;
    }
  }
  const encoded = JSON.stringify(meta);
  return cap(encoded, MAX_META_CHARS);
}

/**
 * Parses an OTLP/HTTP JSON ExportTraceServiceRequest into normalized ClickHouse rows.
 * Supports Langfuse v4 OTLP spans, OpenTelemetry GenAI semantic conventions, and
 * Octopus inference/pipeline timing attributes.
 */
export function parseOtlpTraces(siteId: number, payload: unknown, nowMs = Date.now()): AiObservationRow[] {
  if (!payload || typeof payload !== "object") return [];
  const doc = payload as OtlpExportTraceServiceRequest;
  if (!Array.isArray(doc.resourceSpans)) return [];

  const rows: AiObservationRow[] = [];

  for (const resourceSpan of doc.resourceSpans) {
    const resAttrs = attrsToMap(resourceSpan.resource?.attributes);
    const serviceName = asString(resAttrs["service.name"]);
    const resRelease = asString(resAttrs["service.version"]);
    const resEnv = asString(resAttrs["deployment.environment.name"] ?? resAttrs["deployment.environment"]);

    for (const scopeSpan of resourceSpan.scopeSpans ?? []) {
      const scopeName = asString(scopeSpan.scope?.name);
      for (const span of scopeSpan.spans ?? []) {
        const traceId = asString(span.traceId).trim();
        const spanId = asString(span.spanId).trim();
        if (!traceId || !spanId) continue;

        const attrs = attrsToMap(span.attributes);
        const startMs = nanosToDateMs(span.startTimeUnixNano, nowMs);
        const rawEndMs = nanosToDateMs(span.endTimeUnixNano, startMs);
        const endMs = rawEndMs < startMs ? startMs : rawEndMs;
        const durationMs = Math.round((endMs - startMs) * 1000) / 1000;

        const name = asString(span.name) || "span";
        const model = asString(
          attrs["langfuse.observation.model.name"] ?? attrs["gen_ai.response.model"] ?? attrs["gen_ai.request.model"]
        );
        const provider = asString(
          attrs["langfuse.observation.metadata.provider"] ?? attrs["gen_ai.provider.name"] ?? attrs["gen_ai.system"]
        );
        const rawType = asString(attrs["langfuse.observation.type"] ?? attrs["gen_ai.operation.name"]);
        const observationType = normalizeObservationType(rawType, model !== "", name);

        const usage = extractUsage(attrs);

        // Timings
        let ttftMs = asNonNegFloat(attrs["octopus.timing.ttft_ms"] ?? attrs["gen_ai.server.time_to_first_token_ms"]);
        if (ttftMs === null) {
          const completionStart = asString(attrs["langfuse.observation.completion_start_time"]);
          if (completionStart) {
            const firstMs = Date.parse(completionStart);
            if (Number.isFinite(firstMs) && firstMs >= startMs) {
              ttftMs = Math.round((firstMs - startMs) * 1000) / 1000;
            }
          }
        }

        const prefillMs = asNonNegFloat(attrs["octopus.timing.prefill_ms"]);
        const decodeMs = asNonNegFloat(attrs["octopus.timing.decode_ms"]);
        const guardrailsMs = asNonNegFloat(attrs["octopus.timing.guardrails_ms"]);
        const queueMs = asNonNegFloat(
          attrs["octopus.timing.queue_ms"] ??
            attrs["octopus.timing.retry_wait_ms"] ??
            attrs["langfuse.observation.metadata.waited_ms"]
        );

        let overheadMs = asNonNegFloat(attrs["octopus.timing.overhead_ms"]);
        if (overheadMs === null && (prefillMs !== null || decodeMs !== null)) {
          const accounted = (prefillMs ?? 0) + (decodeMs ?? 0) + (guardrailsMs ?? 0) + (queueMs ?? 0);
          overheadMs = Math.round(Math.max(0, durationMs - accounted) * 1000) / 1000;
        }

        let prefillTokS = asNonNegFloat(attrs["octopus.timing.prefill_tok_s"]);
        if (prefillTokS === null && prefillMs !== null && prefillMs > 0) {
          const evalTokens =
            asNonNegInt(attrs["octopus.cache.prompt_eval_tokens"]) || Math.max(0, usage.input - usage.cacheRead);
          if (evalTokens > 0) {
            prefillTokS = Math.round((evalTokens / (prefillMs / 1000)) * 10) / 10;
          }
        }

        let decodeTokS = asNonNegFloat(attrs["octopus.timing.decode_tok_s"]);
        if (decodeTokS === null && decodeMs !== null && decodeMs > 0 && usage.output > 0) {
          decodeTokS = Math.round((usage.output / (decodeMs / 1000)) * 10) / 10;
        }

        const draftTokens = asNonNegInt(attrs["octopus.speculative.draft_n"]);
        const draftAcceptedTokens = asNonNegInt(attrs["octopus.speculative.draft_accepted"]);

        // Status
        const level = asString(attrs["langfuse.observation.level"]).toUpperCase();
        const otlpStatusCode = span.status?.code;
        const isError = otlpStatusCode === 2 || otlpStatusCode === "STATUS_CODE_ERROR" || level === "ERROR";
        const statusCode: AiStatusCode = isError ? "error" : level === "WARNING" ? "warning" : "ok";
        const statusMessage = cap(
          asString(span.status?.message ?? attrs["langfuse.observation.status_message"] ?? attrs["error.message"]),
          2000
        );

        const httpStatusRaw = asNullableNumber(
          attrs["langfuse.observation.metadata.status"] ?? attrs["http.response.status_code"]
        );
        const httpStatus =
          httpStatusRaw !== null && httpStatusRaw >= 100 && httpStatusRaw <= 599 ? Math.floor(httpStatusRaw) : null;

        const attempts = Math.max(1, asNonNegInt(attrs["langfuse.observation.metadata.attempts"]) || 1);
        const finishReasons = asStringArray(attrs["gen_ai.response.finish_reasons"]);
        const finishReason = asString(
          finishReasons[0] ?? attrs["octopus.finish_reason"] ?? attrs["langfuse.observation.metadata.finish_reason"]
        );

        const costRaw = asNonNegFloat(
          attrs["langfuse.observation.cost_details.total"] ?? attrs["gen_ai.usage.cost_usd"]
        );

        rows.push({
          site_id: siteId,
          trace_id: traceId,
          span_id: spanId,
          parent_span_id: asString(span.parentSpanId).trim(),
          name,
          observation_type: observationType,
          service_name: serviceName,
          environment: asString(attrs["langfuse.environment"]) || resEnv,
          release: asString(attrs["langfuse.release"]) || resRelease,
          session_id: asString(attrs["langfuse.session.id"] ?? attrs["gen_ai.conversation.id"]),
          user_id: asString(attrs["langfuse.user.id"] ?? attrs["enduser.id"]),
          trace_name: asString(attrs["langfuse.trace.name"]) || (span.parentSpanId ? "" : name),
          tags: asStringArray(attrs["langfuse.trace.tags"]),
          start_time: toClickHouseDateTime(startMs),
          end_time: toClickHouseDateTime(endMs),
          duration_ms: durationMs,
          ttft_ms: ttftMs,
          prefill_ms: prefillMs,
          decode_ms: decodeMs,
          guardrails_ms: guardrailsMs,
          overhead_ms: overheadMs,
          queue_ms: queueMs,
          prefill_tok_s: prefillTokS,
          decode_tok_s: decodeTokS,
          provider,
          model,
          account: asString(attrs["langfuse.observation.metadata.account"]),
          input_tokens: usage.input,
          output_tokens: usage.output,
          cache_read_tokens: usage.cacheRead,
          cache_write_tokens: usage.cacheWrite,
          reasoning_tokens: usage.reasoning,
          total_tokens: usage.total,
          draft_tokens: draftTokens,
          draft_accepted_tokens: draftAcceptedTokens,
          cost_usd: costRaw ?? 0,
          status_code: statusCode,
          status_message: statusMessage,
          http_status: httpStatus,
          attempts,
          finish_reason: finishReason,
          input: serializeIo(attrs["langfuse.observation.input"] ?? attrs["langfuse.trace.input"] ?? attrs["gen_ai.prompt"]),
          output: serializeIo(
            attrs["langfuse.observation.output"] ?? attrs["langfuse.trace.output"] ?? attrs["gen_ai.completion"]
          ),
          metadata: buildMetadata(attrs, scopeName),
        });
      }
    }
  }

  return rows;
}

export interface NativeObservationInput {
  trace_id: string;
  span_id: string;
  parent_span_id?: string;
  name: string;
  observation_type?: string;
  service_name?: string;
  environment?: string;
  release?: string;
  session_id?: string;
  user_id?: string;
  trace_name?: string;
  tags?: string[];
  start_time: string | number;
  end_time?: string | number;
  duration_ms?: number;
  ttft_ms?: number | null;
  prefill_ms?: number | null;
  decode_ms?: number | null;
  guardrails_ms?: number | null;
  overhead_ms?: number | null;
  queue_ms?: number | null;
  prefill_tok_s?: number | null;
  decode_tok_s?: number | null;
  provider?: string;
  model?: string;
  account?: string;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  reasoning_tokens?: number;
  total_tokens?: number;
  draft_tokens?: number;
  draft_accepted_tokens?: number;
  cost_usd?: number;
  status_code?: string;
  status_message?: string;
  http_status?: number | null;
  attempts?: number;
  finish_reason?: string;
  input?: unknown;
  output?: unknown;
  metadata?: Record<string, unknown> | string;
}

function parseTimestampMs(v: string | number | undefined, fallbackMs: number): number {
  if (typeof v === "number" && Number.isFinite(v)) return v > 1e13 ? Math.floor(v / 1e6) : Math.floor(v);
  if (typeof v === "string") {
    const parsed = Date.parse(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallbackMs;
}

/** Parses native JSON observation payloads (array or `{ observations: [...] }`). */
export function parseNativeObservations(siteId: number, payload: unknown, nowMs = Date.now()): AiObservationRow[] {
  const items = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray((payload as { observations?: unknown }).observations)
      ? (payload as { observations: unknown[] }).observations
      : [];

  const rows: AiObservationRow[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as NativeObservationInput;
    const traceId = asString(item.trace_id).trim();
    const spanId = asString(item.span_id).trim();
    if (!traceId || !spanId) continue;

    const startMs = parseTimestampMs(item.start_time, nowMs);
    const computedEndMs =
      item.end_time !== undefined
        ? parseTimestampMs(item.end_time, startMs)
        : startMs + Math.max(0, asNullableNumber(item.duration_ms) ?? 0);
    const endMs = computedEndMs < startMs ? startMs : computedEndMs;
    const durationMs =
      asNonNegFloat(item.duration_ms) ?? Math.round((endMs - startMs) * 1000) / 1000;

    const model = asString(item.model);
    const name = asString(item.name) || "span";
    const observationType = normalizeObservationType(asString(item.observation_type), model !== "", name);

    const prefillMs = asNonNegFloat(item.prefill_ms);
    const decodeMs = asNonNegFloat(item.decode_ms);
    const guardrailsMs = asNonNegFloat(item.guardrails_ms);
    const queueMs = asNonNegFloat(item.queue_ms);
    let overheadMs = asNonNegFloat(item.overhead_ms);
    if (overheadMs === null && (prefillMs !== null || decodeMs !== null)) {
      overheadMs = Math.round(Math.max(0, durationMs - (prefillMs ?? 0) - (decodeMs ?? 0) - (guardrailsMs ?? 0) - (queueMs ?? 0)) * 1000) / 1000;
    }

    const inputTokens = asNonNegInt(item.input_tokens);
    const outputTokens = asNonNegInt(item.output_tokens);
    const rawStatus = asString(item.status_code).toLowerCase();
    const statusCode: AiStatusCode = rawStatus === "error" ? "error" : rawStatus === "warning" ? "warning" : "ok";

    const metadata =
      typeof item.metadata === "string"
        ? cap(item.metadata, MAX_META_CHARS)
        : cap(JSON.stringify(item.metadata ?? {}), MAX_META_CHARS);

    rows.push({
      site_id: siteId,
      trace_id: traceId,
      span_id: spanId,
      parent_span_id: asString(item.parent_span_id).trim(),
      name,
      observation_type: observationType,
      service_name: asString(item.service_name),
      environment: asString(item.environment),
      release: asString(item.release),
      session_id: asString(item.session_id),
      user_id: asString(item.user_id),
      trace_name: asString(item.trace_name) || (item.parent_span_id ? "" : name),
      tags: asStringArray(item.tags),
      start_time: toClickHouseDateTime(startMs),
      end_time: toClickHouseDateTime(endMs),
      duration_ms: durationMs,
      ttft_ms: asNonNegFloat(item.ttft_ms),
      prefill_ms: prefillMs,
      decode_ms: decodeMs,
      guardrails_ms: guardrailsMs,
      overhead_ms: overheadMs,
      queue_ms: queueMs,
      prefill_tok_s: asNonNegFloat(item.prefill_tok_s),
      decode_tok_s: asNonNegFloat(item.decode_tok_s),
      provider: asString(item.provider),
      model,
      account: asString(item.account),
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_read_tokens: asNonNegInt(item.cache_read_tokens),
      cache_write_tokens: asNonNegInt(item.cache_write_tokens),
      reasoning_tokens: asNonNegInt(item.reasoning_tokens),
      total_tokens: asNonNegInt(item.total_tokens) || inputTokens + outputTokens,
      draft_tokens: asNonNegInt(item.draft_tokens),
      draft_accepted_tokens: asNonNegInt(item.draft_accepted_tokens),
      cost_usd: asNonNegFloat(item.cost_usd) ?? 0,
      status_code: statusCode,
      status_message: cap(asString(item.status_message), 2000),
      http_status: item.http_status !== undefined && item.http_status !== null ? Math.floor(item.http_status) : null,
      attempts: Math.max(1, asNonNegInt(item.attempts) || 1),
      finish_reason: asString(item.finish_reason),
      input: serializeIo(item.input),
      output: serializeIo(item.output),
      metadata,
    });
  }

  return rows;
}
