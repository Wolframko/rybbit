import type { FastifyReply, FastifyRequest } from "fastify";
import { checkApiKey } from "../../lib/auth-utils.js";
import { timingSafeStringEqual } from "../../lib/signedToken.js";
import { aiObservationQueue } from "../../services/ai/aiObservationQueue.js";
import { parseNativeObservations, parseOtlpTraces } from "../../services/ai/otlpParser.js";

function parseSiteId(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 65535) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim().replace(/^site:/i, "");
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (n > 0 && n <= 65535) return n;
    }
  }
  return null;
}

function parseBasicAuth(header: string | undefined): { username: string; password: string } | null {
  if (!header || !header.startsWith("Basic ")) return null;
  try {
    const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
    const colon = decoded.indexOf(":");
    if (colon < 0) return null;
    return { username: decoded.slice(0, colon), password: decoded.slice(colon + 1) };
  } catch {
    return null;
  }
}

/**
 * Authenticates an OTLP / AI ingest request and resolves the target numeric site_id.
 * Supports:
 *   1. `Authorization: Bearer <rybbit-api-key>` (standard Rybbit user/org API key)
 *   2. `Authorization: Basic base64(<siteId|site:id|publicKey>:<rybbit-api-key|AI_OTEL_INGEST_KEY>)`
 *      — drop-in compatible with Langfuse OTLP v4 credentials (`LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY`).
 *   3. `X-Rybbit-Api-Key` + `X-Rybbit-Site-Id` headers.
 */
async function authenticateAiIngest(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<{ siteId: number } | null> {
  const params = request.params as { siteId?: string } | undefined;
  const query = request.query as { site_id?: string; siteId?: string } | undefined;
  const authHeader = typeof request.headers.authorization === "string" ? request.headers.authorization : undefined;
  const basic = parseBasicAuth(authHeader);

  const siteId =
    parseSiteId(params?.siteId) ??
    parseSiteId(request.headers["x-rybbit-site-id"]) ??
    parseSiteId(query?.site_id ?? query?.siteId) ??
    parseSiteId(basic?.username) ??
    parseSiteId(process.env.AI_OTEL_DEFAULT_SITE_ID);

  if (!siteId) {
    reply.status(400).send({
      error: "Missing or invalid site_id. Pass :siteId in path, X-Rybbit-Site-Id header, ?site_id=, or Basic auth username `site:<id>`.",
    });
    return null;
  }

  // Option A: shared internal ingest key (self-hosted server-to-server deployments)
  const configuredIngestKey = process.env.AI_OTEL_INGEST_KEY?.trim();
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const headerApiKey =
    typeof request.headers["x-rybbit-api-key"] === "string" ? request.headers["x-rybbit-api-key"].trim() : null;
  const presentedKey = bearerToken ?? basic?.password ?? headerApiKey;

  if (!presentedKey) {
    reply.status(401).send({ error: "Missing authorization credential for AI observability ingest" });
    return null;
  }

  if (configuredIngestKey && timingSafeStringEqual(presentedKey, configuredIngestKey)) {
    return { siteId };
  }

  // Option B: standard Rybbit API key (user or org key with access to the site)
  const syntheticReq = {
    ...request,
    headers: {
      ...request.headers,
      authorization: `Bearer ${presentedKey}`,
    },
  } as FastifyRequest;

  const keyResult = await checkApiKey(syntheticReq, { siteId });
  if (keyResult.rateLimited) {
    reply.status(429).send({ error: "Rate limit exceeded" });
    return null;
  }
  if (!keyResult.valid) {
    reply.status(401).send({ error: "Invalid API key or no access to site" });
    return null;
  }

  return { siteId };
}

export async function ingestOtlpTraces(request: FastifyRequest, reply: FastifyReply) {
  const auth = await authenticateAiIngest(request, reply);
  if (!auth) return;

  const rows = parseOtlpTraces(auth.siteId, request.body);
  const accepted = aiObservationQueue.add(rows);

  return reply.status(200).send({
    partialSuccess: accepted < rows.length ? { rejectedSpans: rows.length - accepted } : {},
    accepted,
  });
}

export async function ingestNativeObservations(request: FastifyRequest, reply: FastifyReply) {
  const auth = await authenticateAiIngest(request, reply);
  if (!auth) return;

  const rows = parseNativeObservations(auth.siteId, request.body);
  const accepted = aiObservationQueue.add(rows);

  return reply.status(200).send({
    accepted,
    rejected: rows.length - accepted,
  });
}
