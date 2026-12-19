import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@otterflo/ui/components/button";
import { CloudIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import type { LookupBackend } from "./types";

/** What the page says when this server has no lookup service it can use now, or null when it has one. */
export function backendWords(backend: LookupBackend): { title: string; line: string; link: "link" | "ask" | null } | null {
  if (backend.kind !== "none" && backend.ready) return null;
  switch (backend.kind === "none" ? (backend.reason ?? "not_linked") : backend.reason) {
    case "plan_limit":
      return { title: "This month's allowance is used up", line: "Lookups start again when the workspace's Otterflo Cloud allowance resets on the 1st, or when the plan changes.", link: null };
    case "service_off":
      return { title: "Lookups are off on Otterflo Cloud", line: "This server's link to Otterflo Cloud doesn't include models and lookups. A server admin can turn them on in Settings › Otterflo Cloud.", link: backend.canLink ? "link" : null };
    case "cloud_unreachable":
      return { title: "Otterflo Cloud can't be reached", line: "Lookups come back when the link does. Nothing is charged meanwhile.", link: null };
    case "off":
      return { title: "Otterflo Cloud is off on this server", line: "Lookups need Otterflo Cloud or a lookup service of this server's own.", link: null };
    default:
      return {
        title: "Lookups need a lookup service",
        line: "Lookups need Otterflo Cloud or a lookup service of this server's own.",
        link: backend.canLink ? "link" : "ask",
      };
  }
}

/** Above the grid while the server has no lookup service it can use (the grid stays, to browse). */
export function BackendNotice({ backend }: { backend: LookupBackend }) {
  const words = backendWords(backend);
  if (!words) return null;
  return (
    <div role="status" className="flex items-center gap-3 rounded-[10px] border border-border bg-card px-3.5 py-3">
      <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-[7px] bg-muted text-muted-foreground">
        <HugeiconsIcon icon={CloudIcon} strokeWidth={1.8} className="size-4" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium text-foreground">{words.title}</span>
        <span className="text-xs text-muted-foreground">
          {words.line}
          {words.link === "ask" ? " A server admin can link this server to Otterflo Cloud." : null}
        </span>
      </div>
      {words.link === "link" ? (
        <Link {...at.settings("otterflo-cloud")} className={cn(buttonVariants({ variant: "default" }), "shrink-0")}>
          Link this server
        </Link>
      ) : null}
    </div>
  );
}

/** The Off tab with nothing off. */
export function NothingOff() {
  return <p className="rounded-[10px] border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">Every lookup is on.</p>;
}

/** A search with no match. */
export function NoMatch({ query }: { query: string }) {
  return <p className="rounded-[10px] border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">No lookup matches “{query.trim()}”.</p>;
}
