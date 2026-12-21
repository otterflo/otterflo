import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useDisconnectAccount, useRemind } from "../api";
import { ProviderTile } from "../provider-tile";
import type { CatalogEntry, ConnectedRow } from "../types";
import { KindBadge } from "../kind-badge";
import { CustomServerRow } from "../custom/custom-rows";
import type { McpServerListItem } from "../custom/types";
import { NativeChip } from "./app-card";
import { answersLine, rowStatus, teamFoldersLine, weekCallsLine, whoSignsIn } from "./marketplace";
import { discoverAt } from "./routes";

/**
 * P15: what the team has connected, one row per app: who signs in, the team folders, this week's
 * calls and its status, with Remind for people who need to sign in again and Remove for a shared
 * account nobody used in 30 days (owners and admins). The workspace's custom plugins follow, marked
 * Custom (P22).
 */
export function ConnectedTab({
  rows,
  servers = [],
  entries,
  loading,
  error,
  searching,
  onRetry,
}: {
  rows: readonly ConnectedRow[];
  /** The workspace's custom plugins (MCP servers). */
  servers?: readonly McpServerListItem[];
  entries: readonly CatalogEntry[];
  loading: boolean;
  error: boolean;
  searching: boolean;
  onRetry: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const manage = workspace.role !== "member";
  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        Can’t load what’s connected.
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <div role="table" aria-label="Connected apps" className="flex min-w-0 flex-col overflow-hidden rounded-[10px] border border-border bg-background">
      <div role="row" className="flex h-[34px] shrink-0 items-center gap-4 border-b border-border px-3.5 text-[12px] leading-4 text-muted-foreground">
        <span role="columnheader" className="min-w-0 flex-1">
          App
        </span>
        <span role="columnheader" className="hidden w-[190px] shrink-0 @3xl:block">
          Who signs in
        </span>
        <span role="columnheader" className="hidden w-[190px] shrink-0 @4xl:block">
          Team folders
        </span>
        <span role="columnheader" className="hidden w-[100px] shrink-0 @2xl:block">
          This week
        </span>
        <span role="columnheader" className="w-[220px] shrink-0 text-right">
          Status
        </span>
      </div>
      {loading ? (
        Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="flex h-14 items-center gap-3 border-b border-border px-3.5 last:border-b-0">
            <Skeleton className="size-7 rounded-[7px]" />
            <Skeleton className="h-3 w-40" />
          </div>
        ))
      ) : rows.length === 0 && servers.length === 0 ? (
        <p role="status" className="px-3.5 py-6 text-sm text-muted-foreground">
          {searching ? "Nothing connected by that name." : "Nothing is connected yet. Pick an app in All, and agents can use it under your rules."}
        </p>
      ) : (
        <>
          {rows.map((row) => (
            <Row key={`${row.provider}:${row.accountIds[0] ?? ""}`} row={row} entry={entries.find((entry) => entry.provider === row.provider)} known={entries.length > 0} manage={manage} />
          ))}
          {servers.map((server) => (
            <CustomServerRow key={server.id} server={server} />
          ))}
        </>
      )}
    </div>
  );
}

/** `known`: the catalog is here, so an app missing from it is the workspace's own (Custom), not one still loading. */
function Row({ row, entry, known, manage }: { row: ConnectedRow; entry: CatalogEntry | undefined; known: boolean; manage: boolean }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const remind = useRemind(workspace.id);
  const disconnect = useDisconnectAccount(workspace.id);
  const [removing, setRemoving] = useState(false);
  const who = whoSignsIn(row);
  const status = rowStatus(row, manage);
  const answers = answersLine(row);
  const attention = row.status === "needs_attention";
  // A shared account goes by its own name, its provider and handle under it.
  const account = row.kind === "account" && row.who.mode === "shared" ? row.who.account : null;
  const second = answers ?? (account ? [row.providerName, account.handle].filter(Boolean).join(" · ") : null);
  const target = row.kind === "github" ? at.githubPlugin() : row.kind === "database" && row.who.mode === "shared" ? at.database({ id: row.who.account.accountId, name: row.who.account.name }) : discoverAt.app(row.provider);
  return (
    <div role="row" data-provider={row.provider} data-status={row.status} className={cn("flex h-14 shrink-0 items-center gap-4 border-b border-border px-3.5 last:border-b-0", attention && "bg-warning/5")}>
      <Link {...target} role="cell" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md outline-none focus-visible:bg-accent">
        <ProviderTile provider={row.provider} name={row.providerName} group={entry?.group} connectedDatabase={row.kind === "database"} size={28} />
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-medium text-foreground">{account ? account.name : row.providerName}</span>
            {entry?.via === "direct" ? <NativeChip /> : null}
            {entry ? <KindBadge kind="verified" /> : known ? <KindBadge kind="custom" /> : null}
          </span>
          {second ? <span className="truncate text-[12px] leading-4 text-muted-foreground">{second}</span> : null}
        </span>
      </Link>
      <span role="cell" className="hidden w-[190px] shrink-0 truncate text-xs text-foreground @3xl:block">
        {who.mode} <span className="text-muted-foreground">· {who.detail}</span>
      </span>
      <span role="cell" title={teamFoldersLine(row)} className="hidden w-[190px] shrink-0 truncate text-xs text-foreground @4xl:block">
        {teamFoldersLine(row)}
      </span>
      <span role="cell" className="hidden w-[100px] shrink-0 text-xs text-muted-foreground tabular-nums @2xl:block">
        {row.kind === "github" || row.kind === "database" ? "—" : weekCallsLine(row.weekCalls)}
      </span>
      <span role="cell" className="flex w-[220px] shrink-0 items-center justify-end gap-2 text-[12px] leading-4">
        {status.tone === "success" ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" /> : null}
        <span className={cn("truncate", status.tone === "success" ? "font-medium text-success" : status.tone === "warning" ? "font-medium text-warning" : "text-muted-foreground")}>{status.text}</span>
        {status.action === "remind" ? (
          <button
            type="button"
            disabled={remind.isPending}
            className="shrink-0 rounded-sm font-medium text-primary outline-none hover:text-primary-hover focus-visible:bg-accent disabled:opacity-50"
            onClick={() =>
              remind.mutate(row.provider, {
                onSuccess: (answer) =>
                  toast.success(answer.reminded ? `Reminded ${answer.reminded} ${answer.reminded === 1 ? "person" : "people"}` : "Nobody needs a reminder now", {
                    description: answer.reminded ? `They'll see a nudge to sign in to ${row.providerName} again.` : undefined,
                  }),
                onError: (error) => toast.error("Couldn't remind them", { description: error instanceof Error ? error.message : undefined }),
              })
            }
          >
            Remind
          </button>
        ) : status.action === "remove" ? (
          <button type="button" className="shrink-0 rounded-sm font-medium text-primary outline-none hover:text-primary-hover focus-visible:bg-accent" onClick={() => setRemoving(true)}>
            Remove
          </button>
        ) : status.action === "reconnect" && row.who.mode === "shared" ? (
          <button
            type="button"
            className="shrink-0 rounded-sm font-medium text-primary outline-none hover:text-primary-hover focus-visible:bg-accent"
            onClick={() => row.who.mode === "shared" && void navigate(at.pluginAccount({ id: row.who.account.accountId, handle: row.who.account.handle ?? row.who.account.name }))}
          >
            Open
          </button>
        ) : null}
      </span>
      {row.who.mode === "shared" ? (
        <AlertDialog open={removing} onOpenChange={setRemoving}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove {row.who.account.name}?</AlertDialogTitle>
              <AlertDialogDescription>Nobody used it in 30 days. Agents stop using it now, and routines that need it pause.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                loading={disconnect.isPending}
                onClick={() =>
                  row.who.mode === "shared" &&
                  disconnect.mutate(row.who.account.accountId, {
                    onSuccess: () => setRemoving(false),
                    onError: (error) => toast.error("Couldn't remove it", { description: error instanceof Error ? error.message : undefined }),
                  })
                }
              >
                Remove
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </div>
  );
}
