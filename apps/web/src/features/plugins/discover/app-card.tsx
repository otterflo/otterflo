import { Link } from "@tanstack/react-router";
import { cn } from "@otterflo/ui/lib/utils";
import { KindBadge } from "../kind-badge";
import { ProviderTile } from "../provider-tile";
import type { CatalogEntry, ConnectedRow } from "../types";
import { type CardStatus, cardStatus, toolsLine } from "./marketplace";
import { discoverAt } from "./routes";

/** "Native": Otterflo's own client or tools, not through the connect service. */
export function NativeChip() {
  return <span className="shrink-0 rounded-[4px] bg-subtle px-[5px] text-2xs leading-4 font-medium text-muted-foreground">Native</span>;
}

export function StatusDot({ status }: { status: NonNullable<CardStatus> }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4">
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", status.tone === "success" ? "bg-success" : status.tone === "warning" ? "bg-warning" : "bg-muted-foreground/50")} />
      <span className={cn("shrink-0 font-medium", status.tone === "success" ? "text-success" : status.tone === "warning" ? "text-warning" : "text-muted-foreground")}>{status.label}</span>
      {status.detail ? <span className="truncate text-muted-foreground">· {status.detail}</span> : null}
    </span>
  );
}

/**
 * An app in Popular (P12): its mark, name, "Native" for Otterflo's own, Verified (every catalog app
 * is: Otterflo adds and checks them), "Email · 61 tools", and a
 * status line: Connected with how people sign in, a request, or nothing. Opens its page.
 */
export function AppCard({ entry, row }: { entry: CatalogEntry; row?: ConnectedRow }) {
  const status = cardStatus(entry, row);
  return (
    <Link
      {...discoverAt.app(entry.provider)}
      data-app={entry.provider}
      className={cn("flex min-w-0 flex-col gap-3 rounded-[10px] border border-border bg-background p-3.5 outline-none hover:bg-sidebar focus-visible:bg-accent", !entry.available && "opacity-60")}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={32} />
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-foreground">{entry.name}</span>
            {entry.via === "direct" ? <NativeChip /> : null}
            <KindBadge kind="verified" compact />
          </span>
          <span className="truncate text-[12px] leading-4 text-muted-foreground">{toolsLine(entry)}</span>
        </span>
      </span>
      {status ? <StatusDot status={status} /> : <span className="h-4 text-[12px] leading-4 text-muted-foreground">{entry.available ? "" : "Not available here"}</span>}
    </Link>
  );
}

/** An app in the All apps grid (P12): compact, a row of its mark, name and tools. */
export function AppTile({ entry }: { entry: CatalogEntry }) {
  return (
    <Link
      {...discoverAt.app(entry.provider)}
      data-app={entry.provider}
      className={cn("flex h-14 min-w-0 items-center gap-2.5 rounded-[10px] border border-border bg-background px-3 outline-none hover:bg-sidebar focus-visible:bg-accent", !entry.available && "opacity-60")}
    >
      <ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={28} />
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-xs font-medium text-foreground">{entry.name}</span>
          {entry.via === "direct" ? <NativeChip /> : null}
          <KindBadge kind="verified" compact />
        </span>
        <span className="truncate text-[12px] leading-4 text-muted-foreground">{toolsLine(entry)}</span>
      </span>
    </Link>
  );
}
