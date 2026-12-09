export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1) return "<1 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

export function formatTokens(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function formatTokPerSec(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K tok/s`;
  return `${n.toFixed(1)} tok/s`;
}

export function formatPercent(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `${n.toFixed(1)}%`;
}

export function parseUtcMs(ts: string): number {
  if (!ts) return 0;
  const normalized = ts.includes("T") ? ts : ts.replace(" ", "T");
  const withZ = /(?:Z|[+-]\d{2}:?\d{2})$/.test(normalized) ? normalized : `${normalized}Z`;
  const parsed = Date.parse(withZ);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatTimestampMs(ts: string): string {
  const ms = parseUtcMs(ts);
  if (!ms) return ts || "—";
  const d = new Date(ms);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatTimeOnlyMs(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  const mmm = String(d.getMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${mmm}`;
}

export interface TimingSegment {
  key: "prefill" | "decode" | "overhead" | "guardrails" | "tools" | "launch" | "unprofiled";
  ms: number;
  colorClass: string;
  dotColor: string;
}

export function buildTimingSegments(input: {
  prefill_ms?: number | null;
  decode_ms?: number | null;
  overhead_ms?: number | null;
  guardrails_ms?: number | null;
  tool_ms?: number | null;
  launch_ms?: number | null;
  generation_ms?: number | null;
}): TimingSegment[] {
  const prefill = Math.max(0, input.prefill_ms ?? 0);
  const decode = Math.max(0, input.decode_ms ?? 0);
  const overhead = Math.max(0, input.overhead_ms ?? 0);
  const guardrails = Math.max(0, input.guardrails_ms ?? 0);
  const tools = Math.max(0, input.tool_ms ?? 0);
  const launch = Math.max(0, input.launch_ms ?? 0);
  const accountedGen = prefill + decode + overhead + guardrails;
  const unprofiled = Math.max(0, (input.generation_ms ?? 0) - accountedGen);

  const segments: TimingSegment[] = [
    { key: "prefill", ms: prefill, colorClass: "bg-sky-400 dark:bg-sky-400", dotColor: "#38bdf8" },
    { key: "decode", ms: decode, colorClass: "bg-[#99aaff] dark:bg-[#b3bfff]", dotColor: "#b3bfff" },
    { key: "overhead", ms: overhead, colorClass: "bg-amber-500 dark:bg-amber-400", dotColor: "#fbbf24" },
    { key: "guardrails", ms: guardrails, colorClass: "bg-violet-500 dark:bg-violet-400", dotColor: "#a78bfa" },
    { key: "tools", ms: tools, colorClass: "bg-emerald-500 dark:bg-emerald-400", dotColor: "#34d399" },
    { key: "launch", ms: launch, colorClass: "bg-neutral-400 dark:bg-neutral-500", dotColor: "#737373" },
    { key: "unprofiled", ms: unprofiled, colorClass: "bg-neutral-300 dark:bg-neutral-600", dotColor: "#525252" },
  ];

  return segments.filter(s => s.ms > 0.1);
}
