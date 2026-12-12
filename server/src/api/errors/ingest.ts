import type { FastifyReply, FastifyRequest } from "fastify";
import { checkApiKey } from "../../lib/auth-utils.js";
import { timingSafeStringEqual } from "../../lib/signedToken.js";
import { ingestSentryEvents, verifySiteSentryKey } from "../../services/errors/errorIngestService.js";
import {
  decompressBody,
  parseSentryAuthHeader,
  parseSentryEnvelope,
  parseSentryEventPayload,
} from "../../services/errors/sentryParser.js";

function parseSiteId(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw > 0 && raw <= 65535) return raw;
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const n = Number(raw.trim());
    if (n > 0 && n <= 65535) return n;
  }
  return null;
}

async function authenticateSentryIngest(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<{ siteId: number } | null> {
  const params = request.params as { siteId?: string } | undefined;
  const query = request.query as { sentry_key?: string } | undefined;
  const siteId = parseSiteId(params?.siteId);
  if (!siteId) {
    reply.status(400).send({ error: "Invalid siteId in Sentry DSN path" });
    return null;
  }

  const sentryAuth = parseSentryAuthHeader(
    typeof request.headers["x-sentry-auth"] === "string" ? request.headers["x-sentry-auth"] : undefined
  );
  const authHeader = typeof request.headers.authorization === "string" ? request.headers.authorization : undefined;
  const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const headerApiKey =
    typeof request.headers["x-rybbit-api-key"] === "string" ? request.headers["x-rybbit-api-key"].trim() : null;

  const presentedKey = sentryAuth.sentryKey || query?.sentry_key?.trim() || bearer || headerApiKey || "";
  if (!presentedKey) {
    reply.status(401).send({ error: "Missing Sentry key or API key" });
    return null;
  }

  // 1. Per-site Sentry public key
  if (await verifySiteSentryKey(siteId, presentedKey)) {
    return { siteId };
  }

  // 2. Shared internal ingest key (AI_OTEL_INGEST_KEY / SENTRY_INGEST_KEY)
  const sharedKeys = [process.env.SENTRY_INGEST_KEY?.trim(), process.env.AI_OTEL_INGEST_KEY?.trim()].filter(
    (k): k is string => Boolean(k)
  );
  for (const key of sharedKeys) {
    if (timingSafeStringEqual(presentedKey, key)) {
      return { siteId };
    }
  }

  // 3. Standard Rybbit API key with access to site
  const syntheticReq = {
    ...request,
    headers: { ...request.headers, authorization: `Bearer ${presentedKey}` },
  } as FastifyRequest;
  const keyResult = await checkApiKey(syntheticReq, { siteId });
  if (keyResult.rateLimited) {
    reply.status(429).send({ error: "Rate limit exceeded" });
    return null;
  }
  if (keyResult.valid) {
    return { siteId };
  }

  reply.status(401).send({ error: "Invalid Sentry DSN key" });
  return null;
}

function bodyToText(request: FastifyRequest): string {
  const encoding =
    typeof request.headers["content-encoding"] === "string" ? request.headers["content-encoding"] : undefined;
  if (Buffer.isBuffer(request.body)) {
    return decompressBody(request.body, encoding);
  }
  if (typeof request.body === "string") {
    return request.body;
  }
  if (request.body && typeof request.body === "object") {
    return JSON.stringify(request.body);
  }
  return "";
}

export async function ingestSentryEnvelope(request: FastifyRequest, reply: FastifyReply) {
  const auth = await authenticateSentryIngest(request, reply);
  if (!auth) return;

  let text: string;
  try {
    text = bodyToText(request);
  } catch {
    return reply.status(400).send({ error: "Failed to decompress Sentry envelope" });
  }

  const { envelopeId, events } = parseSentryEnvelope(text);
  const { accepted } = await ingestSentryEvents(auth.siteId, events);

  return reply.status(200).send({ id: envelopeId ?? "", accepted });
}

export async function ingestSentryStore(request: FastifyRequest, reply: FastifyReply) {
  const auth = await authenticateSentryIngest(request, reply);
  if (!auth) return;

  let raw: Record<string, unknown>;
  try {
    const text = bodyToText(request);
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return reply.status(400).send({ error: "Invalid JSON payload" });
  }

  const event = parseSentryEventPayload(raw);
  await ingestSentryEvents(auth.siteId, [event]);

  return reply.status(200).send({ id: event.eventId });
}
