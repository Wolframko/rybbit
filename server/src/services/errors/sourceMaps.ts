import NodeCache from "node-cache";
import { sql } from "../../db/postgres/postgres.js";
import type { ParsedStackFrame } from "./sentryParser.js";

interface RawSourceMapV3 {
  version: number;
  sources?: string[];
  sourcesContent?: (string | null)[];
  names?: string[];
  mappings?: string;
}

interface Segment {
  genCol: number;
  sourceIdx: number;
  origLine: number; // 0-based
  origCol: number; // 0-based
  nameIdx: number; // -1 if none
}

interface DecodedSourceMap {
  sources: string[];
  sourcesContent: (string | null)[];
  names: string[];
  lines: Segment[][];
}

const VLQ_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VLQ_LOOKUP = new Int8Array(128).fill(-1);
for (let i = 0; i < VLQ_CHARS.length; i++) {
  VLQ_LOOKUP[VLQ_CHARS.charCodeAt(i)] = i;
}

function decodeVlq(str: string, indexRef: { i: number }): number {
  let result = 0;
  let shift = 0;
  let continuation = true;
  while (continuation && indexRef.i < str.length) {
    const code = str.charCodeAt(indexRef.i++);
    const digit = code < 128 ? VLQ_LOOKUP[code] : -1;
    if (digit < 0) break;
    continuation = (digit & 32) !== 0;
    result += (digit & 31) << shift;
    shift += 5;
  }
  const isNeg = (result & 1) === 1;
  const value = result >> 1;
  return isNeg ? -value : value;
}

export function decodeSourceMap(mapJson: string): DecodedSourceMap | null {
  let raw: RawSourceMapV3;
  try {
    raw = JSON.parse(mapJson) as RawSourceMapV3;
  } catch {
    return null;
  }
  if (raw.version !== 3 || typeof raw.mappings !== "string") return null;

  const sources = Array.isArray(raw.sources) ? raw.sources : [];
  const sourcesContent = Array.isArray(raw.sourcesContent) ? raw.sourcesContent : [];
  const names = Array.isArray(raw.names) ? raw.names : [];
  const lines: Segment[][] = [];

  let sourceIdx = 0;
  let origLine = 0;
  let origCol = 0;
  let nameIdx = 0;

  const mappings = raw.mappings;
  const ref = { i: 0 };
  let currentLine: Segment[] = [];
  let genCol = 0;

  while (ref.i < mappings.length) {
    const ch = mappings.charCodeAt(ref.i);
    if (ch === 59) {
      // ';'
      lines.push(currentLine);
      currentLine = [];
      genCol = 0;
      ref.i++;
      continue;
    }
    if (ch === 44) {
      // ','
      ref.i++;
      continue;
    }

    genCol += decodeVlq(mappings, ref);
    if (ref.i >= mappings.length || mappings.charCodeAt(ref.i) === 44 || mappings.charCodeAt(ref.i) === 59) {
      continue;
    }
    sourceIdx += decodeVlq(mappings, ref);
    origLine += decodeVlq(mappings, ref);
    origCol += decodeVlq(mappings, ref);

    let segName = -1;
    if (ref.i < mappings.length && mappings.charCodeAt(ref.i) !== 44 && mappings.charCodeAt(ref.i) !== 59) {
      nameIdx += decodeVlq(mappings, ref);
      segName = nameIdx;
    }

    currentLine.push({ genCol, sourceIdx, origLine, origCol, nameIdx: segName });
  }
  lines.push(currentLine);

  return { sources, sourcesContent, names, lines };
}

export function lookupOriginalPosition(
  decoded: DecodedSourceMap,
  line1Based: number,
  col1Based: number
): {
  source: string;
  line: number;
  column: number;
  name?: string;
  pre_context?: string[];
  context_line?: string;
  post_context?: string[];
} | null {
  const lineIdx = line1Based - 1;
  if (lineIdx < 0 || lineIdx >= decoded.lines.length) return null;
  const segments = decoded.lines[lineIdx];
  if (!segments || segments.length === 0) return null;

  const targetCol = Math.max(0, col1Based - 1);
  // Binary search for greatest genCol <= targetCol
  let lo = 0;
  let hi = segments.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].genCol <= targetCol) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const seg = segments[best];
  const source = decoded.sources[seg.sourceIdx];
  if (!source) return null;

  const content = decoded.sourcesContent[seg.sourceIdx];
  let pre_context: string[] | undefined;
  let context_line: string | undefined;
  let post_context: string[] | undefined;

  if (typeof content === "string" && content.length > 0) {
    const srcLines = content.split(/\r?\n/);
    if (seg.origLine >= 0 && seg.origLine < srcLines.length) {
      context_line = srcLines[seg.origLine].slice(0, 500);
      pre_context = srcLines.slice(Math.max(0, seg.origLine - 3), seg.origLine).map(l => l.slice(0, 500));
      post_context = srcLines.slice(seg.origLine + 1, seg.origLine + 4).map(l => l.slice(0, 500));
    }
  }

  return {
    source,
    line: seg.origLine + 1,
    column: seg.origCol + 1,
    ...(seg.nameIdx >= 0 && decoded.names[seg.nameIdx] ? { name: decoded.names[seg.nameIdx] } : {}),
    ...(pre_context ? { pre_context } : {}),
    ...(context_line !== undefined ? { context_line } : {}),
    ...(post_context ? { post_context } : {}),
  };
}

const mapCache = new NodeCache({ stdTTL: 600, maxKeys: 120, useClones: false });

export function invalidateSourceMapCache(siteId: number, release: string): void {
  mapCache.del(`${siteId}:${release}`);
}

interface StoredSourceMap {
  url_prefix: string;
  decoded: DecodedSourceMap;
}

async function loadReleaseSourceMaps(siteId: number, release: string): Promise<StoredSourceMap[]> {
  if (!release) return [];
  const cacheKey = `${siteId}:${release}`;
  const cached = mapCache.get<StoredSourceMap[]>(cacheKey);
  if (cached) return cached;

  const rows = await sql<{ url_prefix: string; map_json: string }[]>`
    SELECT url_prefix, map_json
    FROM release_sourcemaps
    WHERE site_id = ${siteId} AND release = ${release}
  `;

  const parsed: StoredSourceMap[] = [];
  for (const row of rows) {
    const decoded = decodeSourceMap(row.map_json);
    if (decoded) parsed.push({ url_prefix: row.url_prefix, decoded });
  }
  mapCache.set(cacheKey, parsed);
  return parsed;
}

function normalizeAssetKey(raw: string): string {
  const noQuery = raw.split(/[?#]/, 1)[0];
  try {
    return new URL(noQuery).pathname.replace(/^\/+/, "");
  } catch {
    return noQuery.replace(/^~?\/+/, "");
  }
}

function findMatchingMap(maps: StoredSourceMap[], filename: string): DecodedSourceMap | null {
  const clean = normalizeAssetKey(filename);
  const base = clean.split("/").pop() ?? clean;

  for (const entry of maps) {
    const key = normalizeAssetKey(entry.url_prefix).replace(/\.map$/, "");
    if (key === clean || clean.endsWith("/" + key) || key.endsWith("/" + clean)) {
      return entry.decoded;
    }
  }
  for (const entry of maps) {
    const keyBase = (normalizeAssetKey(entry.url_prefix).replace(/\.map$/, "").split("/").pop() ?? "");
    if (keyBase && keyBase === base) {
      return entry.decoded;
    }
  }
  return null;
}

export async function symbolicateFrames(
  siteId: number,
  release: string,
  frames: ParsedStackFrame[]
): Promise<ParsedStackFrame[]> {
  if (!release || frames.length === 0) return frames;
  const maps = await loadReleaseSourceMaps(siteId, release);
  if (maps.length === 0) return frames;

  return frames.map(frame => {
    if (frame.lineno === null) return frame;
    const decoded = findMatchingMap(maps, frame.abs_path || frame.filename);
    if (!decoded) return frame;
    const mapped = lookupOriginalPosition(decoded, frame.lineno, frame.colno ?? 1);
    if (!mapped) return frame;

    return {
      ...frame,
      original_filename: frame.filename,
      filename: mapped.source.replace(/^webpack:\/\/[^/]*\//, "").replace(/^\.\.\//, ""),
      function: mapped.name ?? frame.function,
      lineno: mapped.line,
      colno: mapped.column,
      in_app: !mapped.source.includes("node_modules"),
      symbolicated: true,
      ...(mapped.pre_context ? { pre_context: mapped.pre_context } : {}),
      ...(mapped.context_line !== undefined ? { context_line: mapped.context_line } : {}),
      ...(mapped.post_context ? { post_context: mapped.post_context } : {}),
    };
  });
}
