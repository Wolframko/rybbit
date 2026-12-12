"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Bell, Plus, Send, Trash2 } from "lucide-react";
import { useExtracted } from "next-intl";
import { useState } from "react";
import {
  createAlertRule,
  deleteAlertRule,
  testAlertRule,
  updateAlertRule,
  type AlertRule,
} from "@/api/analytics/endpoints/issues";
import { useAlertDeliveries, useAlertRules } from "@/api/analytics/hooks/errors/useIssues";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export function AlertsTab() {
  const t = useExtracted();
  const site = useStore(s => s.site);
  const queryClient = useQueryClient();

  const rules = useAlertRules();
  const deliveries = useAlertDeliveries();

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<AlertRule["kind"]>("new_issue");
  const [channel, setChannel] = useState<AlertRule["channel"]>("telegram");
  const [botToken, setBotToken] = useState("");
  const [chatId, setChatId] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [threshold, setThreshold] = useState(10);
  const [windowMins, setWindowMins] = useState(5);
  const [cooldownMins, setCooldownMins] = useState(10);
  const [service, setService] = useState("");
  const [model, setModel] = useState("");
  const [httpStatus, setHttpStatus] = useState("");
  const [testResult, setTestResult] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["alert-rules"] });
    void queryClient.invalidateQueries({ queryKey: ["alert-deliveries"] });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!site || !name.trim()) return;
    setSaving(true);
    try {
      await createAlertRule(site, {
        name: name.trim(),
        kind,
        channel,
        enabled: true,
        config: {
          cooldown_minutes: cooldownMins,
          ...(kind === "error_spike" || kind === "ai_error_spike"
            ? { threshold, window_minutes: windowMins }
            : {}),
          ...(service.trim() ? { service: service.trim() } : {}),
          ...(model.trim() ? { model: model.trim() } : {}),
          ...(httpStatus.trim() ? { http_status: Number(httpStatus) } : {}),
          ...(channel === "telegram"
            ? { ...(botToken.trim() ? { bot_token: botToken.trim() } : {}), chat_id: chatId.trim() }
            : { webhook_url: webhookUrl.trim(), ...(webhookSecret.trim() ? { webhook_secret: webhookSecret.trim() } : {}) }),
        },
      });
      setShowForm(false);
      setName("");
      setBotToken("");
      setWebhookSecret("");
      invalidate();
    } finally {
      setSaving(false);
    }
  };

  const toggleRule = async (rule: AlertRule) => {
    if (!site) return;
    await updateAlertRule(site, rule.id, { enabled: !rule.enabled });
    invalidate();
  };

  const removeRule = async (ruleId: string) => {
    if (!site) return;
    await deleteAlertRule(site, ruleId);
    invalidate();
  };

  const runTest = async (ruleId: string) => {
    if (!site) return;
    setTestResult(prev => ({ ...prev, [ruleId]: "..." }));
    try {
      const res = await testAlertRule(site, ruleId);
      setTestResult(prev => ({
        ...prev,
        [ruleId]: res.data.ok ? t("Sent") : `Error: ${res.data.error ?? "failed"}`,
      }));
      void queryClient.invalidateQueries({ queryKey: ["alert-deliveries"] });
    } catch (err) {
      setTestResult(prev => ({ ...prev, [ruleId]: err instanceof Error ? err.message : "Error" }));
    }
  };

  const kindLabel = (k: AlertRule["kind"]) => {
    switch (k) {
      case "new_issue": return t("New issue");
      case "regression": return t("Issue regression");
      case "error_spike": return t("Error frequency spike");
      case "ai_error_spike": return t("AI error spike (429/500/OOM)");
      case "uptime_down": return t("Uptime down / recovery");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-amber-500" />
          <h2 className="text-sm font-semibold">{t("Alert Rules (Telegram & Webhook)")}</h2>
        </div>
        <Button size="sm" onClick={() => setShowForm(v => !v)}>
          <Plus className="h-3.5 w-3.5 mr-1" /> {t("New Rule")}
        </Button>
      </div>

      {showForm && (
        <Card className="p-4 border-neutral-200 dark:border-neutral-800">
          <form onSubmit={e => void handleCreate(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
            <label className="space-y-1">
              <span className="text-neutral-500">{t("Rule Name")}</span>
              <input
                required
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder={t("e.g. Prod regressions to Telegram")}
                className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-950"
              />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">{t("Trigger")}</span>
              <select
                value={kind}
                onChange={e => setKind(e.target.value as AlertRule["kind"])}
                className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-950"
              >
                <option value="new_issue">{t("New issue")}</option>
                <option value="regression">{t("Issue regression")}</option>
                <option value="error_spike">{t("Error frequency spike")}</option>
                <option value="ai_error_spike">{t("AI error spike (429/500/OOM)")}</option>
                <option value="uptime_down">{t("Uptime down / recovery")}</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">{t("Channel")}</span>
              <select
                value={channel}
                onChange={e => setChannel(e.target.value as AlertRule["channel"])}
                className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-950"
              >
                <option value="telegram">Telegram Bot</option>
                <option value="webhook">Webhook (JSON POST)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">{t("Cooldown (minutes)")}</span>
              <input
                type="number"
                min={0}
                max={10080}
                value={cooldownMins}
                onChange={e => setCooldownMins(Number(e.target.value))}
                className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-950"
              />
            </label>

            {(kind === "error_spike" || kind === "ai_error_spike") && (
              <>
                <label className="space-y-1">
                  <span className="text-neutral-500">{t("Threshold (events)")}</span>
                  <input
                    type="number"
                    min={1}
                    value={threshold}
                    onChange={e => setThreshold(Number(e.target.value))}
                    className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-950"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-neutral-500">{t("Window (minutes)")}</span>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={windowMins}
                    onChange={e => setWindowMins(Number(e.target.value))}
                    className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-950"
                  />
                </label>
              </>
            )}

            {kind === "ai_error_spike" ? (
              <>
                <label className="space-y-1">
                  <span className="text-neutral-500">{t("Model filter (optional)")}</span>
                  <input
                    value={model}
                    onChange={e => setModel(e.target.value)}
                    placeholder="zai/glm-5.3 or strata"
                    className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 font-mono dark:border-neutral-800 dark:bg-neutral-950"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-neutral-500">{t("HTTP status filter (optional)")}</span>
                  <input
                    value={httpStatus}
                    onChange={e => setHttpStatus(e.target.value)}
                    placeholder="429 or 500"
                    className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 font-mono dark:border-neutral-800 dark:bg-neutral-950"
                  />
                </label>
              </>
            ) : kind !== "uptime_down" ? (
              <label className="space-y-1">
                <span className="text-neutral-500">{t("Service filter (optional)")}</span>
                <input
                  value={service}
                  onChange={e => setService(e.target.value)}
                  placeholder="octopus-api"
                  className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 font-mono dark:border-neutral-800 dark:bg-neutral-950"
                />
              </label>
            ) : null}

            {channel === "telegram" ? (
              <>
                <label className="space-y-1">
                  <span className="text-neutral-500">{t("Telegram Chat ID")}</span>
                  <input
                    required
                    value={chatId}
                    onChange={e => setChatId(e.target.value)}
                    placeholder="-1001234567890"
                    className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 font-mono dark:border-neutral-800 dark:bg-neutral-950"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-neutral-500">{t("Bot Token (or leave empty to use ALERT_TELEGRAM_BOT_TOKEN)")}</span>
                  <input
                    type="password"
                    value={botToken}
                    onChange={e => setBotToken(e.target.value)}
                    placeholder="123456:ABC-..."
                    className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 font-mono dark:border-neutral-800 dark:bg-neutral-950"
                  />
                </label>
              </>
            ) : (
              <>
                <label className="space-y-1">
                  <span className="text-neutral-500">{t("Webhook URL")}</span>
                  <input
                    required
                    type="url"
                    value={webhookUrl}
                    onChange={e => setWebhookUrl(e.target.value)}
                    placeholder="https://hooks.example.com/alerts"
                    className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 font-mono dark:border-neutral-800 dark:bg-neutral-950"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-neutral-500">{t("HMAC Secret (optional)")}</span>
                  <input
                    type="password"
                    value={webhookSecret}
                    onChange={e => setWebhookSecret(e.target.value)}
                    className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 font-mono dark:border-neutral-800 dark:bg-neutral-950"
                  />
                </label>
              </>
            )}

            <div className="sm:col-span-2 flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowForm(false)}>
                {t("Cancel")}
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? t("Saving...") : t("Create Rule")}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {rules.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : (rules.data?.length ?? 0) === 0 ? (
        <Card className="p-8 text-center text-xs text-neutral-500 border-neutral-200 dark:border-neutral-800">
          {t("No alert rules configured yet.")}
        </Card>
      ) : (
        <div className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
          {(rules.data ?? []).map(rule => (
            <div key={rule.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm">{rule.name}</span>
                  <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] dark:bg-neutral-800">
                    {kindLabel(rule.kind)}
                  </span>
                  <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[11px] text-blue-800 dark:bg-blue-900/40 dark:text-blue-300">
                    {rule.channel}
                  </span>
                </div>
                <div className="text-neutral-500">
                  {rule.config.threshold ? `≥ ${rule.config.threshold} / ${rule.config.window_minutes ?? 5}m · ` : ""}
                  {t("cooldown {m}m", { m: String(rule.config.cooldown_minutes ?? 10) })}
                  {rule.last_triggered_at ? ` · ${t("last fired")} ${new Date(rule.last_triggered_at).toLocaleString()}` : ""}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {testResult[rule.id] && <span className="text-[11px] text-neutral-500">{testResult[rule.id]}</span>}
                <Button variant="outline" size="sm" onClick={() => void runTest(rule.id)}>
                  <Send className="h-3 w-3 mr-1" /> {t("Test")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => void toggleRule(rule)}>
                  {rule.enabled ? t("Disable") : t("Enable")}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void removeRule(rule.id)}>
                  <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Recent deliveries */}
      {(deliveries.data?.length ?? 0) > 0 && (
        <Card className="p-4 space-y-2 border-neutral-200 dark:border-neutral-800">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{t("Recent Deliveries")}</h3>
          <div className="divide-y divide-neutral-100 text-xs dark:divide-neutral-800">
            {(deliveries.data ?? []).map(d => (
              <div key={d.id} className="flex items-center justify-between gap-2 py-1.5">
                <div className="min-w-0">
                  <span
                    className={cn(
                      "mr-2 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase",
                      d.status === "sent"
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
                        : "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300"
                    )}
                  >
                    {d.status}
                  </span>
                  <span className="font-medium">{d.rule_name}</span>:{" "}
                  <span className="text-neutral-500">{d.error_message || d.summary}</span>
                </div>
                <span className="shrink-0 text-[11px] text-neutral-400">{new Date(d.created_at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
