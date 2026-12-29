import { Link } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { CloudIcon } from "@otterflo/ui/lib/icons";
import { at } from "@/lib/links";
import { Strip } from "@/features/tools/strip";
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

/** While the server has no lookup service it can use. What there would be still shows under it, to look through. */
export function BackendNotice({ backend, className }: { backend: LookupBackend; className?: string }) {
  const words = backendWords(backend);
  if (!words) return null;
  return (
    <Strip
      role="status"
      icon={CloudIcon}
      className={className}
      action={
        words.link === "link" ? (
          <Link {...at.settings("otterflo-cloud")} className={buttonVariants()}>
            Link this server
          </Link>
        ) : null
      }
    >
      <p className="font-medium text-foreground">{words.title}</p>
      <p className="text-xs text-muted-foreground">
        {words.line}
        {words.link === "ask" ? " A server admin can link this server to Otterflo Cloud." : null}
      </p>
    </Strip>
  );
}

export function NothingOff() {
  return <EmptyState title="Every lookup is on" className="flex-none pt-24" />;
}

export function NoMatch({ query, onClear }: { query: string; onClear: () => void }) {
  return (
    <EmptyState
      title={`No lookup matches “${query.trim()}”`}
      action={
        <Button variant="outline" size="page" onClick={onClear}>
          Clear search
        </Button>
      }
      className="flex-none pt-24"
    />
  );
}
