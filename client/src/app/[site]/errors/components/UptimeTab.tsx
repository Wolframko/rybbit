"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Activity, Play, Plus, Trash2 } from "lucide-react";
import { useExtracted } from "next-intl";
import { useState } from "react";
import {
  checkUptimeMonitorNow,
  createUptimeMonitor,
  deleteUptimeMonitor,
  updateUptimeMonitor,
  type UptimeMonitor,
} from "@/api/analytics/endpoints/issues";
import { useUptimeMonitors } from "@/api/analytics/hooks/errors/useIssues";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export function UptimeTab() {
  const t = useExtracted();
  const site = useStore(s => s.site);
  const queryClient = useQueryClient();
  const monitors = useUptimeMonitors();

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [method, setMethod] = useState("GET");
  const [intervalSec, setIntervalSec] = useState(60);
  const [expectedStatus, setExpectedStatus] = useState("200-299");
  const [expectedBody, setExpectedBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["uptime-monitors"] });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!site || !name.trim() || !url.trim()) return;
    setSaving(true);
    try {
      await createUptimeMonitor(site, {
        name: name.trim(),
        url: url.trim(),
        method,
        interval_seconds: intervalSec,
        expected_status: expectedStatus.trim() || "200-299",
        expected_body: expectedBody.trim() || null,
        enabled: true,
      });
      setShowForm(false);
      setName("");
      setUrl("");
      setExpectedBody("");
      invalidate();
    } finally {
      setSaving(false);
    }
  };

  const runNow = async (id: string) => {
    if (!site) return;
    setCheckingId(id);
    try {
      await checkUptimeMonitorNow(site, id);
      invalidate();
    } finally {
      setCheckingId(null);
    }
  };

  const toggle = async (m: UptimeMonitor) => {
    if (!site) return;
    await updateUptimeMonitor(site, m.id, { enabled: !m.enabled });
    invalidate();
  };

  const remove = async (id: string) => {
    if (!site) return;
    await deleteUptimeMonitor(site, id);
    invalidate();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-emerald-500" />
          <h2 className="text-sm font-semibold">{t("Uptime & Synthetic Healthchecks")}</h2>
        </div>
        <Button size="sm" onClick={() => setShowForm(v => !v)}>
          <Plus className="h-3.5 w-3.5 mr-1" /> {t("New Monitor")}
        </Button>
      </div>

      {showForm && (
        <Card className="p-4 border-neutral-200 dark:border-neutral-800">
          <form onSubmit={e => void handleCreate(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
            <label className="space-y-1">
              <span className="text-neutral-500">{t("Monitor Name")}</span>
              <input
                required
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder={t("e.g. Octopus API /ready or llama-swap")}
                className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-950"
              />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">URL</span>
              <input
                required
                type="url"
                value={url}
                onChange={e => setUrl(e.target.value)}
                placeholder="https://octopus.ef.winr.pro/api/ready"
                className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 font-mono dark:border-neutral-800 dark:bg-neutral-950"
              />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">{t("Interval (seconds)")}</span>
              <input
                type="number"
                min={15}
                max={3600}
                value={intervalSec}
                onChange={e => setIntervalSec(Number(e.target.value))}
                className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-950"
              />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">{t("Expected HTTP status")}</span>
              <input
                value={expectedStatus}
                onChange={e => setExpectedStatus(e.target.value)}
                placeholder="200-299"
                className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 font-mono dark:border-neutral-800 dark:bg-neutral-950"
              />
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">{t("HTTP Method")}</span>
              <select
                value={method}
                onChange={e => setMethod(e.target.value)}
                className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-950"
              >
                <option value="GET">GET</option>
                <option value="HEAD">HEAD</option>
                <option value="POST">POST</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-neutral-500">{t("Expected body substring (optional)")}</span>
              <input
                value={expectedBody}
                onChange={e => setExpectedBody(e.target.value)}
                placeholder="ready"
                className="w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 font-mono dark:border-neutral-800 dark:bg-neutral-950"
              />
            </label>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowForm(false)}>
                {t("Cancel")}
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? t("Saving...") : t("Create Monitor")}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {monitors.isLoading ? (
        <Skeleton className="h-36 w-full" />
      ) : (monitors.data?.length ?? 0) === 0 ? (
        <Card className="p-8 text-center text-xs text-neutral-500 border-neutral-200 dark:border-neutral-800">
          {t("No uptime monitors yet. Add HTTP checks for /ready, llama-swap, CUA relay, or public endpoints.")}
        </Card>
      ) : (
        <div className="space-y-3">
          {(monitors.data ?? []).map(m => (
            <Card key={m.id} className="p-4 space-y-2.5 border-neutral-200 dark:border-neutral-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase",
                        m.last_status === "up"
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
                          : m.last_status === "down"
                            ? "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300"
                            : "bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400"
                      )}
                    >
                      {m.last_status ?? "pending"}
                    </span>
                    <span className="font-semibold text-sm">{m.name}</span>
                    {!m.enabled && (
                      <span className="text-[11px] text-neutral-400">({t("paused")})</span>
                    )}
                  </div>
                  <div className="font-mono text-xs text-neutral-500">
                    {m.method} {m.url} · every {m.interval_seconds}s
                  </div>
                  {m.last_error && (
                    <div className="text-xs text-rose-600 dark:text-rose-400">{m.last_error}</div>
                  )}
                </div>

                <div className="flex items-center gap-4 text-xs tabular-nums">
                  <div className="text-right">
                    <div className="font-semibold">{m.uptime_24h_pct !== null ? `${m.uptime_24h_pct}%` : "—"}</div>
                    <div className="text-[10px] text-neutral-500">24h</div>
                  </div>
                  <div className="text-right">
                    <div className="font-semibold">{m.uptime_7d_pct !== null ? `${m.uptime_7d_pct}%` : "—"}</div>
                    <div className="text-[10px] text-neutral-500">7d</div>
                  </div>
                  <div className="text-right">
                    <div className="font-semibold">{m.p95_ms_24h !== null ? `${m.p95_ms_24h}ms` : "—"}</div>
                    <div className="text-[10px] text-neutral-500">p95</div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="sm" disabled={checkingId === m.id} onClick={() => void runNow(m.id)}>
                      <Play className="h-3 w-3 mr-1" /> {t("Check")}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => void toggle(m)}>
                      {m.enabled ? t("Pause") : t("Resume")}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void remove(m.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  </div>
                </div>
              </div>

              {/* 40-bar recent history */}
              {m.recent_checks.length > 0 && (
                <div className="flex h-5 items-center gap-0.5">
                  {m.recent_checks.map((c, idx) => (
                    <div
                      key={idx}
                      title={`${c.timestamp} · ${c.status.toUpperCase()} (${c.status_code ?? "err"}) · ${Math.round(c.response_time_ms)}ms${c.error_message ? ` — ${c.error_message}` : ""}`}
                      className={cn(
                        "h-full flex-1 rounded-xs",
                        c.status === "up" ? "bg-emerald-500/80" : "bg-rose-500"
                      )}
                    />
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
