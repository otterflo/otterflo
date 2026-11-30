import { useMemo } from "react";
import { env } from "@/env";
import type { StorageClient } from "@/lib/storage/client";
import type { DownloadLink } from "@/lib/storage/types";

/*
 * Dragging a file out of the browser onto the computer: Chromium's `DownloadURL` drag type.
 * The file is saved there as a copy and stays in Otterflo. A drag can't wait for the network,
 * so a file row asks for a 2-minute download link while the pointer rests on it
 * (`contracts/access-token.md`, "Download links"), and the drag hands over a link that's ready.
 * Safari and Firefox have no such drag type: there, Download in the file's menu saves a copy.
 */

export const DOWNLOAD_URL_TYPE = "DownloadURL";

/** How long a link is counted on, from when it arrived: its 2 minutes less a margin, so a computer clock that's off doesn't matter. */
export const LINK_LIFETIME_MS = 110_000;
/** A link with less than this left is asked for again when the pointer comes back. */
export const REFRESH_BEFORE_MS = 60_000;
/** A drag hands over only a link with at least this left. */
export const DRAG_MIN_LEFT_MS = 15_000;
/** How long the pointer rests on a row before its link is asked for. */
export const HOVER_DELAY_MS = 120;

interface BrowserInfo {
  userAgent: string;
  userAgentData?: { brands?: readonly { brand: string }[]; mobile?: boolean };
}

/** Desktop Chromium (Chrome, Edge, Arc, Brave, Opera): the browsers that take `DownloadURL`. */
export function supportsDragOut(browser: BrowserInfo | undefined = globalThis.navigator as BrowserInfo | undefined): boolean {
  if (!browser) return false;
  const data = browser.userAgentData;
  if (data?.brands) return !data.mobile && data.brands.some((entry) => entry.brand === "Chromium");
  const agent = browser.userAgent;
  return /\bChrome\/\d/.test(agent) && !/\bMobile\b|\bAndroid\b/.test(agent);
}

/** Where the front end serves `GET /v1/downloads/{ticket}`: `VITE_DOWNLOADS_URL`, else `/_downloads` on this origin. */
export function downloadsBase(configured: string, origin: string): string {
  return (configured || `${origin}/_downloads`).replace(/\/+$/, "");
}

/** A name the drag type can carry: no colons (it separates the parts) and no control characters. */
export function dragFileName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\u0000-\u001f\u007f:]/g, "-").trim();
  return clean || "download";
}

/** The `DownloadURL` value: `<media type>:<file name>:<absolute URL>`. Chromium splits it at the first two colons. */
export function downloadUrlValue(link: Pick<DownloadLink, "mediaType" | "name" | "ticket">, base: string): string {
  const essence = (link.mediaType.split(";")[0] ?? "").trim().toLowerCase();
  const type = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(essence) ? essence : "application/octet-stream";
  return `${type}:${dragFileName(link.name)}:${base}/${encodeURIComponent(link.ticket)}`;
}

interface Entry {
  link: DownloadLink;
  /** On this computer's clock. */
  expiresAt: number;
}

/** The links for one storage session: asked for ahead of a drag, at most one request per file at a time. */
export class DownloadLinks {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Set<string>();

  constructor(
    private readonly create: (nodeId: string) => Promise<DownloadLink>,
    private readonly now: () => number = Date.now,
  ) {}

  /** Asks for a link, unless one for this version with time to spare is here or on its way. */
  prefetch(nodeId: string, version: number | null | undefined): void {
    const entry = this.entries.get(nodeId);
    if (entry && matches(entry.link, version) && entry.expiresAt - this.now() > REFRESH_BEFORE_MS) return;
    if (this.pending.has(nodeId)) return;
    this.pending.add(nodeId);
    void this.create(nodeId)
      .then((link) => {
        this.entries.set(nodeId, { link, expiresAt: this.now() + LINK_LIFETIME_MS });
      })
      // No link means no drag out; Download in the menu still works.
      .catch(() => {})
      .finally(() => this.pending.delete(nodeId));
  }

  /** A link for this version with enough time left for a drag, or null. */
  ready(nodeId: string, version: number | null | undefined): DownloadLink | null {
    const entry = this.entries.get(nodeId);
    if (!entry || !matches(entry.link, version)) return null;
    return entry.expiresAt - this.now() >= DRAG_MIN_LEFT_MS ? entry.link : null;
  }
}

/** A file saved since its link was made needs a new one, so the copy is what the row shows. */
function matches(link: DownloadLink, version: number | null | undefined): boolean {
  return version == null || link.version === version;
}

/** The active storage session's links, or null where a drag out can't work. */
export function useDownloadLinks(storage: StorageClient | null | undefined): DownloadLinks | null {
  return useMemo(() => (storage && supportsDragOut() ? new DownloadLinks((nodeId) => storage.createDownloadLink(nodeId)) : null), [storage]);
}

/** `downloadsBase` for this page. */
export function pageDownloadsBase(): string {
  return downloadsBase(env.downloadsUrl, globalThis.location?.origin ?? "");
}
