"use client";

import { useParams, usePathname, useRouter } from "next/navigation";
import { useAiTraceDetail } from "@/api/analytics/hooks/ai/useAiObservability";
import { useSetPageTitle } from "@/hooks/useSetPageTitle";
import { getSiteRouteContext } from "@/lib/siteRoute";
import { TraceWaterfallView } from "./components/TraceWaterfallView";

export function AiTracePage() {
  const params = useParams<{ traceId?: string }>();
  const pathname = usePathname();
  const router = useRouter();
  const traceId = typeof params?.traceId === "string" ? decodeURIComponent(params.traceId) : "";

  useSetPageTitle(traceId ? `Trace ${traceId.slice(0, 8)}` : "AI Trace");
  const { data, isLoading, isError } = useAiTraceDetail(traceId);

  const handleBack = () => {
    const { siteId, privateKey } = getSiteRouteContext(pathname);
    if (!siteId) return router.back();
    router.push(privateKey ? `/${siteId}/${privateKey}/ai` : `/${siteId}/ai`);
  };

  return (
    <div className="mx-auto max-w-[1360px] p-2 md:p-4">
      <TraceWaterfallView detail={data} isLoading={isLoading} isError={isError} onBack={handleBack} />
    </div>
  );
}
