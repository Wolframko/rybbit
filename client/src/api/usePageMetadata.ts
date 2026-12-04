import { useQuery } from "@tanstack/react-query";

interface PageMetadata {
  title?: string;
  description?: string;
  image?: string;
  url?: string;
  siteName?: string;
  favicon?: string;
}

// External api.microlink.io lookup disabled for air-gapped compliance.
export function usePageMetadata(pageUrl: string | null) {
  return useQuery({
    queryKey: ["page-metadata", pageUrl],
    queryFn: async (): Promise<PageMetadata> => ({}),
    enabled: false,
  });
}
