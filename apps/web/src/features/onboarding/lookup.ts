/**
 * Words and counts for the lookup (W54's checklist, W55's heading chip, W59's tools row).
 */
import type { CheckId, DetectedTool, Lookup } from "./types";

const LABELS: Record<CheckId, string> = {
  homepage: "Homepage",
  name: "Name",
  logo: "Logo",
  colors: "Colours",
  businessType: "Business type",
  description: "What you do",
  tools: "Tools you use",
  enrichment: "Size and place",
};

export const checkLabel = (id: CheckId) => LABELS[id];

export const CHECK_ORDER: readonly CheckId[] = ["homepage", "name", "logo", "colors", "businessType", "description", "tools", "enrichment"];

/** "5 of 8": checks looked at (found or not) out of those the lookup will look at. */
export function lookupCount(lookup: Pick<Lookup, "checks"> | null): { done: number; total: number } {
  if (!lookup) return { done: 0, total: 8 };
  const counted = lookup.checks.filter((check) => check.status !== "skipped");
  return { done: counted.filter((check) => check.status === "found" || check.status === "none").length, total: counted.length };
}

/** The check being read now: the first one still pending, while the lookup runs. */
export function runningCheck(lookup: Pick<Lookup, "checks" | "status"> | null): CheckId | null {
  if (!lookup || lookup.status !== "running") return null;
  return lookup.checks.find((check) => check.status === "pending")?.id ?? null;
}

/** "8 of 8 read · 3 s" on W55. */
export function lookupSummary(lookup: Pick<Lookup, "checks" | "status" | "createdAt" | "finishedAt"> | null): string {
  const { done, total } = lookupCount(lookup);
  if (lookup?.status === "done" && lookup.finishedAt) {
    const seconds = Math.max(1, Math.round((Date.parse(lookup.finishedAt) - Date.parse(lookup.createdAt)) / 1000));
    if (Number.isFinite(seconds)) return `${done} of ${total} read · ${seconds} s`;
  }
  return `${done} of ${total} read`;
}

/** "Intercom, HubSpot and Stripe". */
export function toolNames(tools: readonly Pick<DetectedTool, "name">[]): string {
  const names = tools.map((tool) => tool.name);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** A page's path for the source chips: `https://fernway.com/about` → `/about`, the homepage → its domain. */
export function pagePath(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.pathname === "/" || parsed.pathname === "" ? parsed.hostname.replace(/^www\./, "") : parsed.pathname.replace(/\/$/, "");
  } catch {
    return url;
  }
}
