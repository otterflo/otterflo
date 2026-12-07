import { useEffect, useState } from "react";
import { env } from "@/env";
import { isApiRequest } from "./auth-fetch";
import { isDesktop } from "./bridge";

/*
 * Images the product API serves need the person's session: a workspace's logo, an approval card's
 * media. In a browser the session cookie rides along with an `<img>`. In the desktop app the API
 * takes the active account's token instead (auth-fetch.ts), which an `<img>` can't send, so the
 * request was refused and the workspace square fell back to its letter. There the image is fetched
 * through the app's `fetch`, which adds the token, and shown from a blob URL.
 */

/** Loaded images by their URL (the URL carries a version, so a new logo is a new entry). */
const loaded = new Map<string, string>();
/** Loads under way, shared by every square showing the same logo. */
const loading = new Map<string, Promise<string | null>>();

/**
 * The image at `url` as a blob URL, fetched with `fetchImpl` (the app's own `fetch`, which carries
 * the account's token). Null when it can't be read; a failure isn't kept, so the next look asks again.
 */
export function loadApiImage(
  url: string,
  fetchImpl: (input: string) => Promise<Response> = (input) => fetch(input),
  toObjectUrl: (blob: Blob) => string = (blob) => URL.createObjectURL(blob),
): Promise<string | null> {
  const ready = loaded.get(url);
  if (ready) return Promise.resolve(ready);
  let pending = loading.get(url);
  if (!pending) {
    pending = fetchImpl(url)
      .then(async (response) => (response.ok ? toObjectUrl(await response.blob()) : null))
      .catch(() => null)
      .then((src) => {
        loading.delete(url);
        if (src) loaded.set(url, src);
        return src;
      });
    loading.set(url, pending);
  }
  return pending;
}

/** The blob URL already loaded for `url`, if any. */
export function loadedApiImage(url: string): string | null {
  return loaded.get(url) ?? null;
}

/** Forgets every loaded image (tests). */
export function forgetApiImages(): void {
  loaded.clear();
  loading.clear();
}

/** Whether `url` must be fetched with the account's token to show: an API image in the desktop app. */
export function needsToken(url: string, desktop: boolean, apiUrl: string, page: string): boolean {
  return desktop && isApiRequest(url, new URL(apiUrl).origin, page);
}

/**
 * What an `<img>` should show for `url`: the URL itself in a browser (and for anything not the
 * API's); in the desktop app, its blob URL once loaded. `undefined` while it loads, `null` when it
 * can't be read or there is no URL.
 */
export function useApiImage(url: string | null | undefined): string | null | undefined {
  const viaToken = Boolean(url) && needsToken(url!, isDesktop(), env.apiUrl, globalThis.location?.href ?? env.apiUrl);
  const [result, setResult] = useState<{ url: string; src: string | null } | null>(null);
  useEffect(() => {
    if (!url || !viaToken || loadedApiImage(url)) return;
    let live = true;
    void loadApiImage(url).then((src) => {
      if (live) setResult({ url, src });
    });
    return () => {
      live = false;
    };
  }, [url, viaToken]);
  if (!url) return null;
  if (!viaToken) return url;
  return loadedApiImage(url) ?? (result?.url === url ? result.src : undefined);
}
