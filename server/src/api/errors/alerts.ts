import { randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { sql } from "../../db/postgres/postgres.js";
import { alertService, type AlertRuleConfig, type AlertRuleRow } from "../../services/alerts/alertService.js";

const alertRuleSchema = z.object({
  name: z.string().min(1).max(160),
  kind: z.enum(["new_issue", "regression", "error_spike", "ai_error_spike", "uptime_down"]),
  enabled: z.boolean().optional().default(true),
  channel: z.enum(["telegram", "webhook"]),
  config: z
    .object({
      cooldown_minutes: z.number().int().min(0).max(10_080).optional(),
      threshold: z.number().int().min(1).max(100_000).optional(),
      window_minutes: z.number().int().min(1).max(1440).optional(),
      service: z.string().max(120).optional(),
      environment: z.string().max(80).optional(),
      level: z.string().max(20).optional(),
      model: z.string().max(160).optional(),
      http_status: z.number().int().min(100).max(599).optional(),
      monitor_id: z.string().max(120).optional(),
      bot_token: z.string().max(300).optional(),
      chat_id: z.string().max(120).optional(),
      webhook_url: z.string().max(500).optional(),
      webhook_secret: z.string().max(300).optional(),
    })
    .default({}),
});

function sanitizeRule(row: AlertRuleRow) {
  const cfg = row.config ?? {};
  return {
    ...row,
    config: {
      ...cfg,
      bot_token: undefined,
      webhook_secret: undefined,
      has_bot_token: Boolean(cfg.bot_token),
      has_webhook_secret: Boolean(cfg.webhook_secret),
    },
  };
}

export async function listAlertRules(
  request: FastifyRequest<{ Params: { siteId: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const rows = await sql<AlertRuleRow[]>`
    SELECT * FROM alert_rules WHERE site_id = ${siteId} ORDER BY created_at DESC
  `;
  return reply.send({ data: rows.map(sanitizeRule) });
}

export async function createAlertRule(
  request: FastifyRequest<{ Params: { siteId: string }; Body: unknown }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const parsed = alertRuleSchema.safeParse(request.body);
  if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

  const id = randomUUID();
  const { name, kind, enabled, channel, config } = parsed.data;
  const rows = await sql<AlertRuleRow[]>`
    INSERT INTO alert_rules (id, site_id, name, kind, enabled, channel, config)
    VALUES (${id}, ${siteId}, ${name}, ${kind}, ${enabled}, ${channel}, ${JSON.stringify(config)}::jsonb)
    RETURNING *
  `;
  return reply.status(201).send({ data: sanitizeRule(rows[0]) });
}

export async function updateAlertRule(
  request: FastifyRequest<{ Params: { siteId: string; ruleId: string }; Body: unknown }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const ruleId = request.params.ruleId;
  const parsed = alertRuleSchema.partial().safeParse(request.body);
  if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

  const existing = await sql<AlertRuleRow[]>`
    SELECT * FROM alert_rules WHERE id = ${ruleId} AND site_id = ${siteId}
  `;
  if (!existing[0]) return reply.status(404).send({ error: "Alert rule not found" });

  const prev = existing[0];
  const nextConfig: AlertRuleConfig = parsed.data.config
    ? {
        ...prev.config,
        ...parsed.data.config,
        bot_token: parsed.data.config.bot_token?.trim() || prev.config?.bot_token,
        webhook_secret: parsed.data.config.webhook_secret?.trim() || prev.config?.webhook_secret,
      }
    : prev.config;

  const rows = await sql<AlertRuleRow[]>`
    UPDATE alert_rules
    SET
      name = ${parsed.data.name ?? prev.name},
      kind = ${parsed.data.kind ?? prev.kind},
      enabled = ${parsed.data.enabled ?? prev.enabled},
      channel = ${parsed.data.channel ?? prev.channel},
      config = ${JSON.stringify(nextConfig)}::jsonb,
      updated_at = NOW()
    WHERE id = ${ruleId} AND site_id = ${siteId}
    RETURNING *
  `;

  return reply.send({ data: sanitizeRule(rows[0]) });
}

export async function deleteAlertRule(
  request: FastifyRequest<{ Params: { siteId: string; ruleId: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const deleted = await sql`
    DELETE FROM alert_rules WHERE id = ${request.params.ruleId} AND site_id = ${siteId} RETURNING id
  `;
  if (!deleted.length) return reply.status(404).send({ error: "Alert rule not found" });
  return reply.send({ success: true });
}

export async function testAlertRule(
  request: FastifyRequest<{ Params: { siteId: string; ruleId: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const rows = await sql<AlertRuleRow[]>`
    SELECT * FROM alert_rules WHERE id = ${request.params.ruleId} AND site_id = ${siteId}
  `;
  if (!rows[0]) return reply.status(404).send({ error: "Alert rule not found" });

  const result = await alertService.fireRule(
    rows[0],
    {
      kind: rows[0].kind,
      siteId,
      title: `Тестовый алерт Rybbit (${rows[0].name})`,
      summary: "Проверка доставки уведомлений настроена корректно.",
      details: { rule_kind: rows[0].kind, channel: rows[0].channel, test: true },
    },
    true
  );

  return reply.send({ data: result });
}

export async function listAlertDeliveries(
  request: FastifyRequest<{ Params: { siteId: string }; Querystring: { limit?: string } }>,
  reply: FastifyReply
) {
  const siteId = Number(request.params.siteId);
  const limit = Math.min(100, Math.max(1, Number(request.query.limit ?? 30)));
  const rows = await sql<
    {
      id: string;
      rule_id: string;
      rule_name: string;
      channel: string;
      status: string;
      summary: string;
      error_message: string | null;
      created_at: string;
    }[]
  >`
    SELECT d.id, d.rule_id, r.name AS rule_name, r.channel, d.status, d.summary, d.error_message, d.created_at
    FROM alert_deliveries d
    JOIN alert_rules r ON r.id = d.rule_id
    WHERE d.site_id = ${siteId}
    ORDER BY d.created_at DESC
    LIMIT ${limit}
  `;
  return reply.send({ data: rows });
}
