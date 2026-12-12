"use client";

import { useQueryClient } from "@tanstack/react-query";
import { FileCode2, Trash2, Upload } from "lucide-react";
import { useExtracted } from "next-intl";
import { useState } from "react";
import { deleteReleaseSourceMap, uploadReleaseSourceMap } from "@/api/analytics/endpoints/issues";
import { useReleases, useReleaseSourceMaps } from "@/api/analytics/hooks/errors/useIssues";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useStore } from "@/lib/store";

export function ReleasesTab({ onOpenRelease }: { onOpenRelease: (release: string) => void }) {
  const t = useExtracted();
  const site = useStore(s => s.site);
  const queryClient = useQueryClient();
  const [days, setDays] = useState(30);
  const [selectedRelease, setSelectedRelease] = useState<string>("");
  const [uploadRel, setUploadRel] = useState("");
  const [urlPrefix, setUrlPrefix] = useState("");
  const [mapText, setMapText] = useState("");
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const releases = useReleases(days);
  const maps = useReleaseSourceMaps(selectedRelease || null);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!site || !uploadRel.trim() || !urlPrefix.trim() || !mapText.trim()) return;
    setUploading(true);
    setUploadErr(null);
    try {
      await uploadReleaseSourceMap(site, uploadRel.trim(), { url_prefix: urlPrefix.trim(), map: mapText });
      setUrlPrefix("");
      setMapText("");
      setSelectedRelease(uploadRel.trim());
      void queryClient.invalidateQueries({ queryKey: ["releases-health"] });
      void queryClient.invalidateQueries({ queryKey: ["release-sourcemaps"] });
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!urlPrefix) setUrlPrefix(`assets/${file.name.replace(/\.map$/, "")}`);
    setMapText(await file.text());
  };

  const handleDeleteMap = async (rel: string, mapId: string) => {
    if (!site) return;
    await deleteReleaseSourceMap(site, rel, mapId);
    void queryClient.invalidateQueries({ queryKey: ["releases-health"] });
    void queryClient.invalidateQueries({ queryKey: ["release-sourcemaps", rel] });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t("Release Health")}</h2>
        <select
          value={days}
          onChange={e => setDays(Number(e.target.value))}
          className="rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-xs dark:border-neutral-800 dark:bg-neutral-900"
        >
          <option value={7}>{t("Last 7 days")}</option>
          <option value={30}>{t("Last 30 days")}</option>
          <option value={90}>{t("Last 90 days")}</option>
        </select>
      </div>

      {releases.isLoading ? (
        <Skeleton className="h-40 w-full rounded-lg" />
      ) : (releases.data?.length ?? 0) === 0 ? (
        <Card className="p-8 text-center text-xs text-neutral-500 border-neutral-200 dark:border-neutral-800">
          {t("No releases seen yet. Include `release` in your Sentry SDK config or upload a source map below.")}
        </Card>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] uppercase text-neutral-500 dark:border-neutral-800 dark:bg-neutral-950">
              <tr>
                <th className="px-3 py-2">{t("Release")}</th>
                <th className="px-3 py-2 text-right">{t("Crash-free")}</th>
                <th className="px-3 py-2 text-right">{t("New Issues")}</th>
                <th className="px-3 py-2 text-right">{t("Regressions")}</th>
                <th className="px-3 py-2 text-right">{t("Errors")}</th>
                <th className="px-3 py-2 text-right">{t("Users")}</th>
                <th className="px-3 py-2 text-right">{t("Source Maps")}</th>
                <th className="px-3 py-2 text-right">{t("Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {(releases.data ?? []).map(row => (
                <tr key={row.release} className="hover:bg-neutral-50 dark:hover:bg-neutral-850/40">
                  <td className="px-3 py-2 font-mono font-semibold">{row.release}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    <span className={row.crash_free_pct >= 99 ? "text-emerald-600" : row.crash_free_pct >= 95 ? "text-amber-600" : "text-rose-600"}>
                      {row.crash_free_pct.toFixed(1)}%
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.new_issues}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.regressed_issues > 0 ? <span className="font-semibold text-amber-600">{row.regressed_issues}</span> : 0}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.error_events.toLocaleString()}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.affected_users.toLocaleString()}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRelease(row.release);
                        setUploadRel(row.release);
                      }}
                      className="inline-flex items-center gap-1 text-blue-600 hover:underline dark:text-blue-400"
                    >
                      <FileCode2 className="h-3.5 w-3.5" /> {row.sourcemap_count}
                    </button>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button variant="ghost" size="sm" className="text-xs" onClick={() => onOpenRelease(row.release)}>
                      {t("View issues")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Source Maps manager */}
      <Card className="p-4 space-y-3 border-neutral-200 dark:border-neutral-800">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Upload className="h-4 w-4 text-blue-500" />
          {t("Source Maps (Frontend Deobfuscation)")}
        </div>
        <form onSubmit={e => void handleUpload(e)} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <input
            type="text"
            required
            value={uploadRel}
            onChange={e => setUploadRel(e.target.value)}
            placeholder={t("Release (e.g. b8c64b33)")}
            className="rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-mono dark:border-neutral-800 dark:bg-neutral-950"
          />
          <input
            type="text"
            required
            value={urlPrefix}
            onChange={e => setUrlPrefix(e.target.value)}
            placeholder={t("Asset path (e.g. assets/index-HASH.js)")}
            className="rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-mono dark:border-neutral-800 dark:bg-neutral-950"
          />
          <input
            type="file"
            accept=".map,application/json"
            onChange={e => void handleFileChange(e)}
            className="text-xs file:mr-2 file:rounded file:border-0 file:bg-neutral-100 file:px-2.5 file:py-1 file:text-xs dark:file:bg-neutral-800"
          />
          <div className="sm:col-span-3 flex items-center justify-between gap-2">
            {uploadErr ? <span className="text-xs text-rose-600">{uploadErr}</span> : <span className="text-xs text-neutral-500">{mapText ? `${(mapText.length / 1024).toFixed(1)} KB ready` : t("Select a .js.map file to upload.")}</span>}
            <Button type="submit" size="sm" disabled={uploading || !mapText}>
              {uploading ? t("Uploading...") : t("Upload Source Map")}
            </Button>
          </div>
        </form>

        {selectedRelease && (
          <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 space-y-1.5">
            <div className="text-xs font-medium text-neutral-500">
              {t("Uploaded source maps for {release}", { release: selectedRelease })}
            </div>
            {(maps.data ?? []).length === 0 ? (
              <div className="text-xs text-neutral-400">{t("No source maps uploaded for this release.")}</div>
            ) : (
              <div className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
                {(maps.data ?? []).map(m => (
                  <div key={m.id} className="flex items-center justify-between py-1.5">
                    <span className="font-mono">{m.url_prefix}</span>
                    <div className="flex items-center gap-3">
                      <span className="text-neutral-500 tabular-nums">{(m.size_bytes / 1024).toFixed(1)} KB</span>
                      <Button variant="ghost" size="sm" onClick={() => void handleDeleteMap(selectedRelease, m.id)}>
                        <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
