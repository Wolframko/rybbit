import { createHmac, randomUUID } from "node:crypto";
import { clickhouse } from "../../db/clickhouse/clickhouse.js";
import { sql } from "../../db/postgres/postgres.js";
import { createServiceLogger } from "../../lib/logger/logger.js";

const logger = createServiceLogger("alert-service");

export type AlertRuleKind = "new_issue" | "regression" | "error_spike" | "ai_error_spike" | "uptime_down";
export type AlertChannel = "telegram" | "webhook";

export interface AlertRuleConfig {
  cooldown_minutes?: number;
  threshold?: number;
  window_minutes?: number;
  service?: string;
  environment?: string;
  level?: string;
  model?: string;
  http_status?: number;
  monitor_id?: string;
  // Telegram channel
  bot_token?: string;
  chat_id?: string;
  // Webhook channel
  webhook_url?: string;
  webhook_secret?: string;
}

export interface AlertRuleRow {
  id: string;
  site_id: number;
  name: string;
  kind: AlertRuleKind;
  enabled: boolean;
  channel: AlertChannel;
  config: AlertRuleConfig;
  last_triggered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AlertPayload {
  kind: AlertRuleKind;
  siteId: number;
  title: string;
  summary: string;
  details: Record<string, unknown>;
}

function escapeMarkdown(text: string): string {
  return text.replace(/([_*`[\]])/g, "\\$1");
}

function formatTelegramMessage(ruleName: string, payload: AlertPayload): string {
  const icon =
    payload.kind === "uptime_down"
      ? payload.details.status === "up"
        ? "✅"
        : "🔴"
      : payload.kind === "regression"
        ? "♻️"
        : payload.kind === "ai_error_spike"
          ? "🤖"
          : "🚨";
  const lines = [
    `${icon} *${escapeMarkdown(payload.title)}*`,
    `Правило: ${escapeMarkdown(ruleName)}`,
    escapeMarkdown(payload.summary),
  ];
  for (const [k, v] of Object.entries(payload.details)) {
    if (v === undefined || v === null || v === "") continue;
    lines.push(`• ${escapeMarkdown(k)}: \`${String(v).slice(0, 140).replace(/`/g, "'")}\``);
  }
  return lines.join("\n").slice(0, 3900);
}

async function deliverAlert(rule: AlertRuleRow, payload: AlertPayload): Promise<{ ok: boolean; error?: string }> {
  const cfg = rule.config ?? {};
  try {
    if (rule.channel === "telegram") {
      const token = (cfg.bot_token || process.env.ALERT_TELEGRAM_BOT_TOKEN || "").trim();
      const chatId = (cfg.chat_id || process.env.ALERT_TELEGRAM_CHAT_ID || "").trim();
      if (!token || !chatId) {
        return { ok: false, error: "Telegram bot_token or chat_id is not configured" };
      }
      const apiBase = (process.env.TELEGRAM_API_BASE || "https://api.telegram.org").replace(/\/+$/, "");
      const res = await fetch(`${apiBase}/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: formatTelegramMessage(rule.name, payload),
          parse_mode: "Markdown",
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const body = (await res.text().catch(() => "")).slice(0, 300);
        return { ok: false, error: `Telegram HTTP ${res.status}: ${body}` };
      }
      return { ok: true };
    }

    if (rule.channel === "webhook") {
      const url = (cfg.webhook_url || "").trim();
      if (!url || !/^https?:\/\//i.test(url)) {
        return { ok: false, error: "Invalid webhook_url" };
      }
      const bodyStr = JSON.stringify({
        rule: { id: rule.id, name: rule.name, kind: rule.kind },
        event: payload,
        sent_at: new Date().toISOString(),
      });
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (cfg.webhook_secret) {
        headers["x-rybbit-signature"] = `sha256=${createHmac("sha256", cfg.webhook_secret).update(bodyStr).digest("hex")}`;
      }
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: bodyStr,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const body = (await res.text().catch(() => "")).slice(0, 300);
        return { ok: false, error: `Webhook HTTP ${res.status}: ${body}` };
      }
      return { ok: true };
    }

    return { ok: false, error: `Unsupported channel: ${rule.channel}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function inCooldown(rule: AlertRuleRow): boolean {
  const mins = Math.max(0, Number(rule.config?.cooldown_minutes ?? 10));
  if (mins === 0 || !rule.last_triggered_at) return false;
  const lastMs = Date.parse(rule.last_triggered_at);
  return Number.isFinite(lastMs) && Date.now() - lastMs < mins * 60_000;
}

function matchesFilter(rule: AlertRuleRow, meta: { service?: string; environment?: string; level?: string }): boolean {
  const cfg = rule.config ?? {};
  if (cfg.service && meta.service && cfg.service !== meta.service) return false;
  if (cfg.environment && meta.environment && cfg.environment !== meta.environment) return false;
  if (cfg.level && meta.level && cfg.level !== meta.level) return false;
  return true;
}

class AlertService {
  private timer: NodeJS.Timeout | null = null;
  private evaluating = false;

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.evaluateSpikeRules();
    }, 60_000);
    this.timer.unref?.();
    logger.info("Alert spike evaluator started (60s interval)");
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async fireRule(rule: AlertRuleRow, payload: AlertPayload, bypassCooldown = false): Promise<{ ok: boolean; error?: string }> {
    if (!bypassCooldown && inCooldown(rule)) return { ok: true };
    const result = await deliverAlert(rule, payload);
    const deliveryId = randomUUID();
    try {
      await sql`
        INSERT INTO alert_deliveries (id, rule_id, site_id, status, summary, payload, error_message)
        VALUES (
          ${deliveryId},
          ${rule.id},
          ${rule.site_id},
          ${result.ok ? "sent" : "failed"},
          ${payload.summary.slice(0, 500)},
          ${JSON.stringify(payload)}::jsonb,
          ${result.error ?? null}
        )
      `;
      if (result.ok && !bypassCooldown) {
        await sql`UPDATE alert_rules SET last_triggered_at = NOW(), updated_at = NOW() WHERE id = ${rule.id}`;
      }
    } catch (err) {
      logger.error({ err, ruleId: rule.id }, "Failed to record alert delivery");
    }
    return result;
  }

  async onIssueLifecycle(
    kind: "new_issue" | "regression",
    info: {
      siteId: number;
      issueId: string;
      shortId: string;
      title: string;
      service: string;
      environment: string;
      level: string;
      release: string;
      route: string;
    }
  ): Promise<void> {
    try {
      const rules = await sql<AlertRuleRow[]>`
        SELECT * FROM alert_rules
        WHERE site_id = ${info.siteId} AND kind = ${kind} AND enabled = TRUE
      `;
      for (const rule of rules) {
        if (!matchesFilter(rule, info)) continue;
        await this.fireRule(rule, {
          kind,
          siteId: info.siteId,
          title: kind === "new_issue" ? `Новая ошибка ${info.shortId}` : `Регрессия ${info.shortId}`,
          summary: info.title,
          details: {
            issue: info.shortId,
            service: info.service,
            environment: info.environment,
            level: info.level,
            release: info.release,
            route: info.route,
          },
        });
      }
    } catch (err) {
      logger.error({ err, kind, siteId: info.siteId }, "Failed processing issue alert");
    }
  }

  async onUptimeChange(info: {
    siteId: number;
    monitorId: string;
    monitorName: string;
    url: string;
    status: "up" | "down";
    statusCode: number | null;
    latencyMs: number;
    error: string;
  }): Promise<void> {
    try {
      const rules = await sql<AlertRuleRow[]>`
        SELECT * FROM alert_rules
        WHERE site_id = ${info.siteId} AND kind = 'uptime_down' AND enabled = TRUE
      `;
      for (const rule of rules) {
        if (rule.config?.monitor_id && rule.config.monitor_id !== info.monitorId) continue;
        await this.fireRule(
          rule,
          {
            kind: "uptime_down",
            siteId: info.siteId,
            title: info.status === "down" ? `Сервис недоступен: ${info.monitorName}` : `Восстановлен: ${info.monitorName}`,
            summary: info.status === "down" ? info.error || `HTTP ${info.statusCode ?? "timeout"}` : `HTTP ${info.statusCode ?? 200} (${info.latencyMs} мс)`,
            details: {
              status: info.status,
              monitor: info.monitorName,
              url: info.url,
              http_status: info.statusCode,
              latency_ms: info.latencyMs,
            },
          },
          info.status === "up"
        );
      }
    } catch (err) {
      logger.error({ err, siteId: info.siteId, monitorId: info.monitorId }, "Failed processing uptime alert");
    }
  }

  async evaluateSpikeRules(): Promise<void> {
    if (this.evaluating) return;
    this.evaluating = true;
    try {
      const rules = await sql<AlertRuleRow[]>`
        SELECT * FROM alert_rules
        WHERE enabled = TRUE AND kind IN ('error_spike', 'ai_error_spike')
      `;
      for (const rule of rules) {
        if (inCooldown(rule)) continue;
        const threshold = Math.max(1, Number(rule.config?.threshold ?? 10));
        const windowMins = Math.min(1440, Math.max(1, Number(rule.config?.window_minutes ?? 5)));

        if (rule.kind === "error_spike") {
          const conditions = [`site_id = {siteId:UInt16}`, `timestamp >= now('UTC') - INTERVAL {windowMins:UInt32} MINUTE`];
          const params: Record<string, unknown> = { siteId: rule.site_id, windowMins };
          if (rule.config?.service) {
            conditions.push(`service = {service:String}`);
            params.service = rule.config.service;
          }
          if (rule.config?.environment) {
            conditions.push(`environment = {environment:String}`);
            params.environment = rule.config.environment;
          }
          if (rule.config?.level) {
            conditions.push(`level = {level:String}`);
            params.level = rule.config.level;
          }
          const res = await clickhouse.query({
            query: `SELECT count() AS cnt FROM error_events WHERE ${conditions.join(" AND ")}`,
            query_params: params,
            format: "JSONEachRow",
          });
          const rows = await res.json<{ cnt: string | number }>();
          const count = Number(rows[0]?.cnt ?? 0);
          if (count >= threshold) {
            await this.fireRule(rule, {
              kind: "error_spike",
              siteId: rule.site_id,
              title: `Всплеск ошибок (${count} за ${windowMins} мин)`,
              summary: `Порог ${threshold} ошибок превышен за последние ${windowMins} мин.`,
              details: {
                count,
                threshold,
                window_minutes: windowMins,
                service: rule.config?.service,
                environment: rule.config?.environment,
              },
            });
          }
        } else if (rule.kind === "ai_error_spike") {
          const conditions = [
            `site_id = {siteId:UInt16}`,
            `start_time >= now('UTC') - INTERVAL {windowMins:UInt32} MINUTE`,
            `status_code = 'error'`,
          ];
          const params: Record<string, unknown> = { siteId: rule.site_id, windowMins };
          if (rule.config?.model) {
            conditions.push(`model = {model:String}`);
            params.model = rule.config.model;
          }
          if (rule.config?.http_status) {
            conditions.push(`http_status = {httpStatus:UInt16}`);
            params.httpStatus = Number(rule.config.http_status);
          }
          const res = await clickhouse.query({
            query: `SELECT count() AS cnt FROM ai_observations WHERE ${conditions.join(" AND ")}`,
            query_params: params,
            format: "JSONEachRow",
          });
          const rows = await res.json<{ cnt: string | number }>();
          const count = Number(rows[0]?.cnt ?? 0);
          if (count >= threshold) {
            await this.fireRule(rule, {
              kind: "ai_error_spike",
              siteId: rule.site_id,
              title: `Всплеск AI-ошибок (${count} за ${windowMins} мин)`,
              summary: `В AI Observability зафиксировано ${count} ошибок (порог ${threshold}).`,
              details: {
                count,
                threshold,
                window_minutes: windowMins,
                model: rule.config?.model,
                http_status: rule.config?.http_status,
              },
            });
          }
        }
      }
    } catch (err) {
      logger.error({ err }, "Error evaluating spike alert rules");
    } finally {
      this.evaluating = false;
    }
  }
}

export const alertService = new AlertService();
