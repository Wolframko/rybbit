import { gzipSync } from "node:zlib";
import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifySiteSentryKey: vi.fn(),
  ingestSentryEvents: vi.fn(),
  checkApiKey: vi.fn(),
}));

vi.mock("../../services/errors/errorIngestService.js", () => ({
  verifySiteSentryKey: mocks.verifySiteSentryKey,
  ingestSentryEvents: mocks.ingestSentryEvents,
  getOrCreateSiteSentryKey: vi.fn(),
  rotateSiteSentryKey: vi.fn(),
}));

vi.mock("../../lib/auth-utils.js", () => ({
  checkApiKey: mocks.checkApiKey,
}));

import { ingestSentryEnvelope, ingestSentryStore } from "./ingest.js";

describe("Sentry ingest HTTP endpoints", () => {
  beforeEach(() => {
    mocks.verifySiteSentryKey.mockReset();
    mocks.ingestSentryEvents.mockReset();
    mocks.checkApiKey.mockReset();
    mocks.checkApiKey.mockResolvedValue({ valid: false });
  });

  async function buildApp() {
    const app = Fastify();
    const asBuffer = (_req: unknown, body: Buffer, done: (err: Error | null, body?: Buffer) => void) =>
      done(null, body);
    app.addContentTypeParser("*", { parseAs: "buffer" }, asBuffer);
    app.addContentTypeParser("application/json", { parseAs: "buffer" }, asBuffer);
    app.addContentTypeParser("text/plain", { parseAs: "buffer" }, asBuffer);
    app.post("/api/:siteId/envelope/", ingestSentryEnvelope);
    app.post("/api/:siteId/store/", ingestSentryStore);
    await app.ready();
    return app;
  }

  it("accepts gzipped Sentry envelopes authenticated with X-Sentry-Auth", async () => {
    mocks.verifySiteSentryKey.mockResolvedValueOnce(true);
    mocks.ingestSentryEvents.mockResolvedValueOnce({ accepted: 1, issueIds: ["iss-1"] });

    const eventJson = JSON.stringify({
      event_id: "evt-1",
      level: "error",
      release: "v1.2.3",
      exception: { values: [{ type: "TypeError", value: "Cannot read properties of undefined" }] },
    });
    const envelope = [
      JSON.stringify({ event_id: "evt-1" }),
      JSON.stringify({ type: "event", length: Buffer.byteLength(eventJson) }),
      eventJson,
    ].join("\n");

    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/1/envelope/",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "content-encoding": "gzip",
        "x-sentry-auth": "Sentry sentry_version=7, sentry_key=site_pub_key_123",
      },
      payload: gzipSync(Buffer.from(envelope, "utf8")),
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: "evt-1", accepted: 1 });
    expect(mocks.verifySiteSentryKey).toHaveBeenCalledWith(1, "site_pub_key_123");
    expect(mocks.ingestSentryEvents).toHaveBeenCalledWith(
      1,
      expect.arrayContaining([
        expect.objectContaining({
          eventId: "evt-1",
          type: "TypeError",
          release: "v1.2.3",
        }),
      ])
    );
  });

  it("rejects unauthorized envelopes with 401", async () => {
    mocks.verifySiteSentryKey.mockResolvedValueOnce(false);
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/1/envelope/",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": "Sentry sentry_version=7, sentry_key=wrong",
      },
      payload: "{}\n",
    });
    await app.close();

    expect(res.statusCode).toBe(401);
    expect(mocks.ingestSentryEvents).not.toHaveBeenCalled();
  });

  it("accepts legacy Sentry store JSON payloads via sentry_key query param", async () => {
    mocks.verifySiteSentryKey.mockResolvedValueOnce(true);
    mocks.ingestSentryEvents.mockResolvedValueOnce({ accepted: 1, issueIds: ["iss-2"] });

    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/1/store/?sentry_key=site_pub_key_123",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ event_id: "store-1", message: "Manual report", level: "warning" }),
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: "store-1" });
    expect(mocks.ingestSentryEvents).toHaveBeenCalledWith(
      1,
      expect.arrayContaining([expect.objectContaining({ eventId: "store-1", level: "warning", value: "Manual report" })])
    );
  });

  it("accepts @sentry/node v10 envelopes without Content-Type header and preserves Octopus fingerprints", async () => {
    mocks.verifySiteSentryKey.mockResolvedValueOnce(true);
    mocks.ingestSentryEvents.mockResolvedValueOnce({ accepted: 1, issueIds: ["iss-octo"] });

    const eventPayload = {
      event_id: "octo1234",
      level: "error",
      platform: "node",
      release: "b8c64b33",
      environment: "production",
      server_name: "octopus-api",
      fingerprint: ["http", "octopus-api", "GET", "/outage/:id", "503", "docs_unavailable"],
      tags: {
        service: "octopus-api",
        method: "GET",
        route: "/outage/:id",
        status: "503",
        code: "docs_unavailable",
        requestId: "req-99",
      },
      user: { id: "user-42" },
      exception: {
        values: [
          {
            type: "Error",
            value: "request",
            stacktrace: {
              frames: [{ filename: "/app/src/http/logging.ts", function: "logRoute", lineno: 42, in_app: true }],
            },
          },
        ],
      },
    };
    const envelope = [
      JSON.stringify({ event_id: "octo1234", sdk: { name: "sentry.javascript.node", version: "10.76.2" } }),
      JSON.stringify({ type: "event" }),
      JSON.stringify(eventPayload),
    ].join("\n");

    const app = await buildApp();
    // Matches real @sentry/node v10 wire format: query-param auth and omitted Content-Type header.
    const res = await app.inject({
      method: "POST",
      url: "/api/42/envelope/?sentry_version=7&sentry_key=site_pub_key_123&sentry_client=sentry.javascript.node%2F10.76.2",
      payload: Buffer.from(envelope, "utf8"),
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: "octo1234", accepted: 1 });
    expect(mocks.verifySiteSentryKey).toHaveBeenCalledWith(42, "site_pub_key_123");
    expect(mocks.ingestSentryEvents).toHaveBeenCalledWith(
      42,
      expect.arrayContaining([
        expect.objectContaining({
          eventId: "octo1234",
          service: "octopus-api",
          route: "/outage/:id",
          httpMethod: "GET",
          httpStatus: 503,
          userId: "user-42",
          requestId: "req-99",
          release: "b8c64b33",
          environment: "production",
          sdkName: "sentry.javascript.node",
          fingerprint: ["http", "octopus-api", "GET", "/outage/:id", "503", "docs_unavailable"],
        }),
      ])
    );
  });
});
