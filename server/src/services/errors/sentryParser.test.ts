import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  decompressBody,
  parseSentryAuthHeader,
  parseSentryEnvelope,
  parseSentryEventPayload,
} from "./sentryParser.js";

describe("sentryParser", () => {
  it("parses X-Sentry-Auth headers", () => {
    const auth = parseSentryAuthHeader(
      'Sentry sentry_version=7, sentry_client=sentry.javascript.node/10.76.2, sentry_key=abc123def456'
    );
    expect(auth).toEqual({
      sentryKey: "abc123def456",
      sentrySecret: null,
      sentryClient: "sentry.javascript.node/10.76.2",
    });
  });

  it("decompresses gzipped Sentry envelopes and extracts event items while skipping sessions", () => {
    const eventBody = JSON.stringify({
      event_id: "e1a2b3",
      timestamp: 1765500000.123,
      level: "error",
      platform: "node",
      release: "b8c64b33",
      environment: "production",
      tags: { service: "octopus-api", method: "GET", route: "/api/v1/docs", status: "503", code: "docs_unavailable", requestId: "req-42" },
      fingerprint: ["http", "octopus-api", "GET", "/api/v1/docs", "503", "docs_unavailable"],
      user: { id: "user-1" },
      exception: {
        values: [
          {
            type: "Error",
            value: "request",
            stacktrace: {
              frames: [
                { filename: "/app/src/http/logging.ts", function: "write", lineno: 65, colno: 12, in_app: true },
              ],
            },
          },
        ],
      },
      breadcrumbs: {
        values: [{ category: "http", message: "GET /api/v1/docs -> 503", level: "warning" }],
      },
    });
    const sessionBody = JSON.stringify({ sid: "s1", status: "ok" });
    const envelope = [
      JSON.stringify({ event_id: "e1a2b3", sdk: { name: "sentry.javascript.node", version: "10.76.2" } }),
      JSON.stringify({ type: "session", length: Buffer.byteLength(sessionBody) }),
      sessionBody,
      JSON.stringify({ type: "event", length: Buffer.byteLength(eventBody) }),
      eventBody,
    ].join("\n");

    const text = decompressBody(gzipSync(Buffer.from(envelope, "utf8")), "gzip");
    const parsed = parseSentryEnvelope(text);
    expect(parsed.envelopeId).toBe("e1a2b3");
    expect(parsed.events).toHaveLength(1);

    const ev = parsed.events[0];
    expect(ev.service).toBe("octopus-api");
    expect(ev.route).toBe("/api/v1/docs");
    expect(ev.httpMethod).toBe("GET");
    expect(ev.httpStatus).toBe(503);
    expect(ev.requestId).toBe("req-42");
    expect(ev.userId).toBe("user-1");
    expect(ev.release).toBe("b8c64b33");
    expect(ev.sdkName).toBe("sentry.javascript.node");
    expect(ev.fingerprint).toEqual(["http", "octopus-api", "GET", "/api/v1/docs", "503", "docs_unavailable"]);
    expect(ev.frames).toHaveLength(1);
    expect(ev.breadcrumbs).toHaveLength(1);
  });

  it("groups different dynamic IDs into the same default fingerprint when no custom fingerprint is provided", () => {
    const a = parseSentryEventPayload({
      message: "User 550e8400-e29b-41d4-a716-446655440000 failed after 123 ms",
      tags: { service: "api", route: "/api/v1/chats/:id" },
    });
    const b = parseSentryEventPayload({
      message: "User 11111111-2222-3333-4444-555555555555 failed after 999 ms",
      tags: { service: "api", route: "/api/v1/chats/:id" },
    });
    expect(a.fingerprintHash).toBe(b.fingerprintHash);
  });

  it("separates custom HTTP fingerprints even when exception stack is identical", () => {
    const docs = parseSentryEventPayload({
      exception: { values: [{ type: "Error", value: "request" }] },
      fingerprint: ["http", "octopus-api", "GET", "/api/v1/docs", "503", "docs_unavailable"],
    });
    const accounts = parseSentryEventPayload({
      exception: { values: [{ type: "Error", value: "request" }] },
      fingerprint: ["http", "octopus-api", "POST", "/api/v1/chats", "502", "accounts_down"],
    });
    expect(docs.fingerprintHash).not.toBe(accounts.fingerprintHash);
  });
});
