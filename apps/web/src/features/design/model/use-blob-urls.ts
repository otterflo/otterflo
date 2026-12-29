import { useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import type { StorageClient } from "@/lib/storage/client";
import { fileBlobQuery } from "@/features/files/content";

/** A file to show by a `blob:` URL: `key` is what the caller looks it up by (an asset's name, a font's path). */
export interface BlobSource {
  key: string;
  nodeId: string;
  version: number | null;
}

const cacheKeyOf = (source: BlobSource) => `${source.nodeId}@${source.version ?? "latest"}`;

/**
 * `blob:` URLs for files read with the storage token (contracts/design.md, "Showing a design"):
 * assets and font files are fetched once per version and shown from memory, never by their
 * address. URLs are revoked when their file changes or the design closes.
 */
export function useBlobUrls(storage: StorageClient | null, workspaceId: string, sources: readonly BlobSource[]): ReadonlyMap<string, string> {
  const results = useQueries({
    queries: sources.map((source) => ({
      ...fileBlobQuery(storage as StorageClient, workspaceId, source.nodeId, source.version),
      enabled: storage !== null,
      staleTime: Infinity,
    })),
  });
  const cache = useRef(new Map<string, { blob: Blob; url: string }>());
  const sourcesKey = sources.map((source) => `${source.key}|${cacheKeyOf(source)}`).join("\n");
  const dataKey = results.map((result) => result.dataUpdatedAt).join(",");

  const urls = useMemo(() => {
    const next = new Map<string, string>();
    const wanted = new Set(sources.map((source) => source.key));
    sources.forEach((source, index) => {
      const blob = results[index]?.data?.blob;
      let entry = cache.current.get(source.key);
      if (blob && (!entry || entry.blob !== blob)) {
        // A newer version replaces the old URL only once it has loaded, so nothing flickers.
        if (entry) URL.revokeObjectURL(entry.url);
        entry = { blob, url: URL.createObjectURL(blob) };
        cache.current.set(source.key, entry);
      }
      if (entry) next.set(source.key, entry.url);
    });
    for (const [key, entry] of cache.current) {
      if (wanted.has(key)) continue;
      URL.revokeObjectURL(entry.url);
      cache.current.delete(key);
    }
    return next;
    // The keys say when the sources or their data changed; the arrays are new every render.
  }, [sourcesKey, dataKey]);

  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      // A moment later: React's development build closes and opens everything once at the start, with the same addresses.
      queueMicrotask(() => {
        if (!closed.current) return;
        for (const entry of cache.current.values()) URL.revokeObjectURL(entry.url);
        cache.current.clear();
      });
    };
  }, []);
  return urls;
}
