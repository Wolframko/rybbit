import { createHash, randomUUID } from "node:crypto";
import { gunzipSync, inflateSync } from "node:zlib";

export interface ParsedStackFrame {
  filename: string;
  abs_path?: string;
  function: string;
  lineno: number | null;
  colno: number | null;
  in_app: boolean;
  context_line?: string;
  pre_context?: string[];
  post_context?: string[];
  symbolicated?: boolean;
  original_filename?: string;
}

export interface ParsedBreadcrumb {
  timestamp?: string | number;
  category?: string;
  type?: string;
  level?: string;
  message?: string;
  data?: Record<string, unknown>;
}

export interface ParsedSentryEvent {
  eventId: string;
  timestampMs: number;
  level: "fatal" | "error" | "warning" | "info";
  platform: string;
  service: string;
  environment: string;
  release: string;
  type: string;
  value: string;
  title: string;
  culprit: string;
  route: string;
  httpMethod: string;
  httpStatus: number | null;
  userId: string;
  sessionId: string;
  traceId: string;
  requestId: string;
  fingerprint: string[];
  fingerprintHash: string;
  tags: Record<string, string>;
  contexts: Record<string, unknown>;
  extra: Record<string, unknown>;
  breadcrumbs: ParsedBreadcrumb[];
  frames: ParsedStackFrame[];
  request: Record<string, unknown>;
  sdkName: string;
  sdkVersion: string;
}

export interface SentryAuthHeader {
  sentryKey: string | null;
  sentrySecret: string | null;
  sentryClient: string | null;
}

export function parseSentryAuthHeader(header: string | undefined): SentryAuthHeader {
  if (!header) return { sentryKey: null, sentrySecret: null, sentryClient: null };
  const body = header.replace(/^Sentry\s+/i, "");
  let sentryKey: string | null = null;
  let sentrySecret: string | null = null;
  let sentryClient: string | null = null;
  for (const part of body.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const value = part.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (key === "sentry_key") sentryKey = value;
    else if (key === "sentry_secret") sentrySecret = value;
    else if (key === "sentry_client") sentryClient = value;
  }
  return { sentryKey, sentrySecret, sentryClient };
}

export function decompressBody(raw: Buffer, contentEncoding?: string): string {
  const enc = (contentEncoding ?? "").toLowerCase().trim();
  if (enc === "gzip" || (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b)) {
    return gunzipSync(raw).toString("utf8");
  }
  if (enc === "deflate") {
    return inflateSync(raw).toString("utf8");
  }
  return raw.toString("utf8");
}

function normalizeLevel(raw: unknown): "fatal" | "error" | "warning" | "info" {
  const v = typeof raw === "string" ? raw.toLowerCase() : "";
  if (v === "fatal" || v === "critical") return "fatal";
  if (v === "warning" || v === "warn") return "warning";
  if (v === "info" || v === "debug" || v === "log") return "info";
  return "error";
}

function parseTimestampMs(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? Math.round(raw) : Math.round(raw * 1000);
  }
  if (typeof raw === "string" && raw.trim()) {
    const num = Number(raw);
    if (Number.isFinite(num)) return num > 1e12 ? Math.round(num) : Math.round(num * 1000);
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function normalizeTags(raw: unknown): Record<string, string> {
  const tags: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (Array.isArray(item) && item.length >= 2 && typeof item[0] === "string" && item[1] !== undefined) {
        tags[item[0]] = String(item[1]).slice(0, 300);
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v !== undefined && v !== null) tags[k] = String(v).slice(0, 300);
    }
  }
  return tags;
}

function normalizeFrames(raw: unknown): ParsedStackFrame[] {
  if (!Array.isArray(raw)) return [];
  const out: ParsedStackFrame[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const f = item as Record<string, unknown>;
    const filename = String(f.filename ?? f.abs_path ?? "<unknown>").slice(0, 500);
    out.push({
      filename,
      ...(typeof f.abs_path === "string" ? { abs_path: f.abs_path.slice(0, 500) } : {}),
      function: String(f.function ?? "<anonymous>").slice(0, 300),
      lineno: typeof f.lineno === "number" && Number.isFinite(f.lineno) ? f.lineno : null,
      colno: typeof f.colno === "number" && Number.isFinite(f.colno) ? f.colno : null,
      in_app: typeof f.in_app === "boolean" ? f.in_app : !filename.includes("node_modules"),
      ...(typeof f.context_line === "string" ? { context_line: f.context_line.slice(0, 500) } : {}),
      ...(Array.isArray(f.pre_context)
        ? { pre_context: f.pre_context.slice(-5).map(l => String(l).slice(0, 500)) }
        : {}),
      ...(Array.isArray(f.post_context)
        ? { post_context: f.post_context.slice(0, 5).map(l => String(l).slice(0, 500)) }
        : {}),
    });
  }
  return out.slice(-100);
}

function normalizeBreadcrumbs(raw: unknown): ParsedBreadcrumb[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { values?: unknown }).values)
      ? (raw as { values: unknown[] }).values
      : [];
  return list.slice(-50).flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const b = item as Record<string, unknown>;
    return [
      {
        ...(b.timestamp !== undefined ? { timestamp: b.timestamp as string | number } : {}),
        ...(typeof b.category === "string" ? { category: b.category.slice(0, 100) } : {}),
        ...(typeof b.type === "string" ? { type: b.type.slice(0, 60) } : {}),
        ...(typeof b.level === "string" ? { level: b.level.slice(0, 20) } : {}),
        ...(typeof b.message === "string" ? { message: b.message.slice(0, 500) } : {}),
        ...(b.data && typeof b.data === "object" && !Array.isArray(b.data)
          ? { data: b.data as Record<string, unknown> }
          : {}),
      },
    ];
  });
}

function normalizeForGrouping(text: string): string {
  return text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\b0x[0-9a-f]+\b/gi, "<hex>")
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, "<ts>")
    .replace(/\b\d+\b/g, "<n>")
    .trim()
    .slice(0, 240);
}

function computeFingerprint(
  payload: Record<string, unknown>,
  info: {
    type: string;
    value: string;
    frames: ParsedStackFrame[];
    service: string;
    route: string;
    culprit: string;
  }
): { fingerprint: string[]; fingerprintHash: string } {
  const rawFp = Array.isArray(payload.fingerprint)
    ? payload.fingerprint.map(x => String(x)).filter(x => x.length > 0)
    : [];
  const hasCustom = rawFp.length > 0 && !(rawFp.length === 1 && rawFp[0] === "{{ default }}");

  let parts: string[];
  if (hasCustom) {
    parts = rawFp.flatMap(p =>
      p === "{{ default }}" ? defaultFingerprintParts(info) : [p.slice(0, 240)]
    );
  } else {
    parts = defaultFingerprintParts(info);
  }

  const joined = parts.join("\x1f");
  const fingerprintHash = createHash("sha256").update(joined).digest("hex").slice(0, 32);
  return { fingerprint: parts, fingerprintHash };
}

function defaultFingerprintParts(info: {
  type: string;
  value: string;
  frames: ParsedStackFrame[];
  service: string;
  route: string;
  culprit: string;
}): string[] {
  const inAppFrames = info.frames.filter(f => f.in_app);
  const pool = inAppFrames.length > 0 ? inAppFrames : info.frames;
  const topFrame = pool[pool.length - 1];
  if (topFrame) {
    const cleanFile = topFrame.filename.replace(/-[A-Za-z0-9_-]{8}(\.[a-z]+)$/i, "$1");
    return [info.service || "default", info.type || "Error", cleanFile, topFrame.function || "<anonymous>"];
  }
  return [
    info.service || "default",
    info.type || "Error",
    info.route || info.culprit || "",
    normalizeForGrouping(info.value),
  ];
}

function pathnameOf(url: unknown): string {
  if (typeof url !== "string" || !url.trim()) return "";
  try {
    return new URL(url).pathname;
  } catch {
    const end = url.search(/[?#]/);
    return end === -1 ? url : url.slice(0, end);
  }
}

export function parseSentryEventPayload(
  raw: Record<string, unknown>,
  envelopeHeader?: Record<string, unknown>
): ParsedSentryEvent {
  const eventId =
    typeof raw.event_id === "string" && raw.event_id.trim()
      ? raw.event_id.trim().slice(0, 64)
      : typeof envelopeHeader?.event_id === "string" && envelopeHeader.event_id.trim()
        ? envelopeHeader.event_id.trim().slice(0, 64)
        : randomUUID().replace(/-/g, "");

  const tags = normalizeTags(raw.tags);
  const contexts = raw.contexts && typeof raw.contexts === "object" && !Array.isArray(raw.contexts)
    ? (raw.contexts as Record<string, unknown>)
    : {};
  const extra = raw.extra && typeof raw.extra === "object" && !Array.isArray(raw.extra)
    ? (raw.extra as Record<string, unknown>)
    : {};
  const request = raw.request && typeof raw.request === "object" && !Array.isArray(raw.request)
    ? (raw.request as Record<string, unknown>)
    : {};

  // Exception or message
  const exValues =
    raw.exception && typeof raw.exception === "object" && Array.isArray((raw.exception as { values?: unknown }).values)
      ? ((raw.exception as { values: Record<string, unknown>[] }).values)
      : [];
  const primaryEx = exValues[exValues.length - 1];

  const logentry =
    raw.logentry && typeof raw.logentry === "object"
      ? (raw.logentry as { formatted?: unknown; message?: unknown })
      : null;
  const rawMessage =
    typeof logentry?.formatted === "string"
      ? logentry.formatted
      : typeof logentry?.message === "string"
        ? logentry.message
        : typeof raw.message === "string"
          ? raw.message
          : "";

  const type = String(primaryEx?.type ?? (rawMessage ? "Message" : "Error")).slice(0, 160);
  const value = String(primaryEx?.value ?? rawMessage ?? "").slice(0, 2000);
  const title = value && value !== type ? `${type}: ${value}`.slice(0, 300) : type.slice(0, 300);

  const stacktraceObj =
    primaryEx?.stacktrace && typeof primaryEx.stacktrace === "object"
      ? (primaryEx.stacktrace as { frames?: unknown })
      : raw.stacktrace && typeof raw.stacktrace === "object"
        ? (raw.stacktrace as { frames?: unknown })
        : null;
  const frames = normalizeFrames(stacktraceObj?.frames);

  const service = String(tags.service ?? raw.server_name ?? raw.logger ?? "").slice(0, 120);
  const route = String(tags.route ?? raw.transaction ?? pathnameOf(request.url) ?? "").slice(0, 300);
  const lastFrame = frames[frames.length - 1];
  const culprit = String(
    raw.culprit ??
      (lastFrame ? `${lastFrame.function} (${lastFrame.filename})` : route || service)
  ).slice(0, 300);

  const httpMethod = String(tags.method ?? request.method ?? "").toUpperCase().slice(0, 16);
  const rawStatus = tags.status ?? (contexts.response as { status_code?: unknown } | undefined)?.status_code;
  const parsedStatus = rawStatus !== undefined ? Number(rawStatus) : NaN;
  const httpStatus = Number.isInteger(parsedStatus) && parsedStatus >= 100 && parsedStatus <= 599 ? parsedStatus : null;

  const userObj = raw.user && typeof raw.user === "object" ? (raw.user as Record<string, unknown>) : null;
  const userId = String(userObj?.id ?? userObj?.username ?? userObj?.email ?? tags.person ?? tags.user_id ?? "").slice(
    0,
    200
  );
  const sessionId = String(tags.session_id ?? tags.sessionId ?? "").slice(0, 120);
  const traceCtx = contexts.trace && typeof contexts.trace === "object" ? (contexts.trace as Record<string, unknown>) : null;
  const traceId = String(tags.trace_id ?? tags.traceId ?? tags.run_id ?? traceCtx?.trace_id ?? "").slice(0, 120);
  const requestId = String(tags.requestId ?? tags.request_id ?? "").slice(0, 120);

  const sdkObj =
    raw.sdk && typeof raw.sdk === "object"
      ? (raw.sdk as Record<string, unknown>)
      : envelopeHeader?.sdk && typeof envelopeHeader.sdk === "object"
        ? (envelopeHeader.sdk as Record<string, unknown>)
        : null;
  const sdkName = String(sdkObj?.name ?? "").slice(0, 100);
  const sdkVersion = String(sdkObj?.version ?? "").slice(0, 60);

  const { fingerprint, fingerprintHash } = computeFingerprint(raw, {
    type,
    value,
    frames,
    service,
    route,
    culprit,
  });

  return {
    eventId,
    timestampMs: parseTimestampMs(raw.timestamp ?? envelopeHeader?.sent_at),
    level: normalizeLevel(raw.level),
    platform: String(raw.platform ?? "").slice(0, 60),
    service,
    environment: String(raw.environment ?? tags.environment ?? "production").slice(0, 80),
    release: String(raw.release ?? "").slice(0, 160),
    type,
    value,
    title,
    culprit,
    route,
    httpMethod,
    httpStatus,
    userId,
    sessionId,
    traceId,
    requestId,
    fingerprint,
    fingerprintHash,
    tags,
    contexts,
    extra,
    breadcrumbs: normalizeBreadcrumbs(raw.breadcrumbs),
    frames,
    request,
    sdkName,
    sdkVersion,
  };
}

/**
 * Parses a Sentry Envelope (newline-delimited JSON header + item headers + item payloads).
 * Extracts all `event` items and silently skips `session`, `client_report`, `transaction`, etc.
 */
export function parseSentryEnvelope(text: string): {
  envelopeId: string | null;
  events: ParsedSentryEvent[];
} {
  const trimmed = text.trim();
  if (!trimmed) return { envelopeId: null, events: [] };

  // Handle single-JSON payload sent to envelope endpoint by mistake
  const firstNewline = trimmed.indexOf("\n");
  if (firstNewline < 0) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (obj.exception || obj.message || obj.logentry) {
        const event = parseSentryEventPayload(obj);
        return { envelopeId: event.eventId, events: [event] };
      }
      return { envelopeId: typeof obj.event_id === "string" ? obj.event_id : null, events: [] };
    } catch {
      return { envelopeId: null, events: [] };
    }
  }

  let envelopeHeader: Record<string, unknown> = {};
  try {
    envelopeHeader = JSON.parse(trimmed.slice(0, firstNewline)) as Record<string, unknown>;
  } catch {
    return { envelopeId: null, events: [] };
  }

  const envelopeId = typeof envelopeHeader.event_id === "string" ? envelopeHeader.event_id : null;
  const events: ParsedSentryEvent[] = [];
  const buf = Buffer.from(trimmed, "utf8");
  let offset = Buffer.byteLength(trimmed.slice(0, firstNewline), "utf8") + 1;

  while (offset < buf.length) {
    while (offset < buf.length && (buf[offset] === 0x0a || buf[offset] === 0x0d)) offset++;
    if (offset >= buf.length) break;

    const headerEnd = buf.indexOf(0x0a, offset);
    if (headerEnd < 0) break;

    let itemHeader: { type?: string; length?: number };
    try {
      itemHeader = JSON.parse(buf.subarray(offset, headerEnd).toString("utf8")) as {
        type?: string;
        length?: number;
      };
    } catch {
      break;
    }
    offset = headerEnd + 1;

    let payloadText: string;
    if (typeof itemHeader.length === "number" && itemHeader.length >= 0) {
      const end = Math.min(buf.length, offset + itemHeader.length);
      payloadText = buf.subarray(offset, end).toString("utf8");
      offset = end;
      if (offset < buf.length && buf[offset] === 0x0d) offset++;
      if (offset < buf.length && buf[offset] === 0x0a) offset++;
    } else {
      const payloadEnd = buf.indexOf(0x0a, offset);
      if (payloadEnd < 0) {
        payloadText = buf.subarray(offset).toString("utf8");
        offset = buf.length;
      } else {
        payloadText = buf.subarray(offset, payloadEnd).toString("utf8");
        offset = payloadEnd + 1;
      }
    }

    if (itemHeader.type === "event") {
      try {
        const parsed = JSON.parse(payloadText) as Record<string, unknown>;
        events.push(parseSentryEventPayload(parsed, envelopeHeader));
      } catch {
        // Skip malformed item without dropping rest of envelope
      }
    }
  }

  return { envelopeId: envelopeId ?? events[0]?.eventId ?? null, events };
}
