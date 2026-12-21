import { Link } from "@tanstack/react-router";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { KindBadge } from "../kind-badge";
import { CustomServerTile } from "./server-tile";
import { andList, serverListLine, serverListStatus } from "./tools";
import type { McpServerListItem } from "./types";

/*
 * Custom plugins on the Plugins page (P16, P22): a card in All's "Custom plugins", and a row in
 * the Connected tab beside the catalog's apps. Each opens the server's page.
 */

function StatusText({ status }: { status: { text: string; tone: "success" | "warning" | "muted" } }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4">
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", status.tone === "success" ? "bg-success" : status.tone === "warning" ? "bg-warning" : "bg-muted-foreground/50")} />
      <span className={cn("truncate font-medium", status.tone === "success" ? "text-success" : status.tone === "warning" ? "text-warning" : "text-muted-foreground")}>{status.text}</span>
    </span>
  );
}

/** A custom plugin in All: its plug tile, name, Custom, its tools and sharing, and its status. */
export function CustomServerCard({ server }: { server: McpServerListItem }) {
  return (
    <Link
      {...at.customPlugin(server)}
      data-custom-server={server.id}
      className="flex min-w-0 flex-col gap-3 rounded-[10px] border border-border bg-background p-3.5 outline-none hover:bg-sidebar focus-visible:bg-accent"
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <CustomServerTile size={32} />
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-foreground">{server.name}</span>
            <KindBadge kind="custom" />
          </span>
          <span className="truncate text-[12px] leading-4 text-muted-foreground">{serverListLine(server)}</span>
        </span>
      </span>
      <StatusText status={serverListStatus(server)} />
    </Link>
  );
}

/** A custom plugin in the Connected tab, in its columns: who signs in, the team folders, the week (not counted here) and status. */
export function CustomServerRow({ server }: { server: McpServerListItem }) {
  const status = serverListStatus(server);
  const who =
    server.sharing === "shared" ? { mode: "Shared", detail: "one sign-in" } : server.sharing === "each_person" ? { mode: "Each person", detail: `${server.connections ?? 0} signed in` } : { mode: "Only me", detail: server.createdBy?.name ?? "" };
  const folders = server.sharing === "only_me" ? "—" : andList((server.usedBy ?? []).map((entry) => entry.name)) || "—";
  return (
    <div role="row" data-custom-server={server.id} data-status={server.status} className={cn("flex h-14 shrink-0 items-center gap-4 border-b border-border px-3.5 last:border-b-0", status.tone === "warning" && "bg-warning/5")}>
      <Link {...at.customPlugin(server)} role="cell" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md outline-none focus-visible:bg-accent">
        <CustomServerTile size={28} />
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-medium text-foreground">{server.name}</span>
            <KindBadge kind="custom" />
          </span>
          <span className="truncate font-mono text-[12px] leading-4 text-muted-foreground">{server.url}</span>
        </span>
      </Link>
      <span role="cell" className="hidden w-[190px] shrink-0 truncate text-xs text-foreground @3xl:block">
        {who.mode} {who.detail ? <span className="text-muted-foreground">· {who.detail}</span> : null}
      </span>
      <span role="cell" title={folders} className="hidden w-[190px] shrink-0 truncate text-xs text-foreground @4xl:block">
        {folders}
      </span>
      <span role="cell" className="hidden w-[100px] shrink-0 text-xs text-muted-foreground tabular-nums @2xl:block">
        —
      </span>
      <span role="cell" className="flex w-[220px] shrink-0 items-center justify-end">
        <StatusText status={status} />
      </span>
    </div>
  );
}
