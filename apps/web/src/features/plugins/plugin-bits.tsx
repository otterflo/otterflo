import type { ReactNode } from "react";
import { Add01Icon, ArrowUpRight01Icon, HugeiconsIcon, SquareLock01Icon, UserIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { WorkspaceSummary } from "@/lib/api/types";
import { initials } from "@/lib/api/use-workspace";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { firstName } from "@/features/chats/format";
import { ProviderTile } from "./provider-tile";
import type { CatalogEntry, PluginOwner } from "./types";

/*
 * Small parts the Plugins screens share: whose a plugin is (W120's chips), a Connect chip, the
 * external-link mark, and a provider tile with the green check of W121c.
 */

/** "Yours" (tint), the workspace's chip (its logo and name), or someone's own (their first name). */
export function OwnerChip({
  owner,
  viewerId,
  workspace,
  className,
}: {
  owner: PluginOwner;
  viewerId: string;
  workspace: Pick<WorkspaceSummary, "name" | "logo" | "color">;
  className?: string;
}) {
  if (owner.kind === "workspace") {
    return (
      <span className={cn("flex h-5.5 w-fit items-center gap-1.25 rounded-[11px] bg-muted pr-2 pl-1", className)}>
        <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} className="size-3.5 rounded-[4px] text-[8px]" />
        <span className="text-xs font-medium text-foreground">{workspace.name}</span>
      </span>
    );
  }
  if (owner.userId === viewerId) {
    return (
      <span className={cn("flex h-5.5 w-fit items-center gap-1.25 rounded-[11px] bg-tint pr-2 pl-1.5 text-tint-foreground", className)}>
        <HugeiconsIcon icon={UserIcon} strokeWidth={2.2} aria-hidden className="size-3" />
        <span className="text-xs font-medium">Yours</span>
      </span>
    );
  }
  return (
    <span className={cn("flex h-5.5 w-fit items-center gap-1.25 rounded-[11px] bg-muted pr-2 pl-1", className)}>
      <span aria-hidden className="flex size-3.5 items-center justify-center rounded-full bg-background text-[7px] font-semibold text-muted-foreground">
        {initials(owner.name)}
      </span>
      <span className="text-xs font-medium text-foreground">{firstName(owner.name)}’s</span>
    </span>
  );
}

/** A group's Connect chip (W120): the provider's 18px tile, its name and a +; gray with a lock while the server can't connect it (W132). */
export function ConnectChip({ entry, onClick, disabled, locked }: { entry: CatalogEntry; onClick: () => void; disabled?: boolean; locked?: boolean }) {
  if (locked) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        aria-label={`${entry.name}: link this server to Otterflo Cloud to connect it`}
        className="flex h-7 items-center gap-1.5 rounded-sm border border-muted bg-muted pr-2.25 pl-1.25 transition-colors outline-none enabled:hover:border-border focus-visible:border-border-focus disabled:cursor-default"
      >
        <ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={18} className="opacity-45" />
        <span className="text-xs font-medium text-muted-foreground">{entry.name}</span>
        <HugeiconsIcon icon={SquareLock01Icon} strokeWidth={2.2} aria-hidden className="size-2.75 text-muted-foreground" />
      </button>
    );
  }
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={`Connect ${entry.name}`}
      className="flex h-7 items-center gap-1.5 rounded-sm border border-border bg-background pr-2.5 pl-1.25 transition-colors outline-none hover:bg-accent focus-visible:border-border-focus focus-visible:bg-accent disabled:opacity-50"
    >
      <ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={18} />
      <span className="text-xs font-medium text-foreground">{entry.name}</span>
      <HugeiconsIcon icon={Add01Icon} strokeWidth={2} aria-hidden className="size-3 text-muted-foreground" />
    </button>
  );
}

/** ↗ after a button that opens another tab. */
export function OutMark({ className }: { className?: string }) {
  return <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden data-icon="inline-end" className={cn("size-3", className)} />;
}

/** A provider tile with W121c's green check at its corner. */
export function ConnectedTile({ provider, name, group, size = 32 }: { provider: string; name?: string; group?: CatalogEntry["group"]; size?: number }) {
  return (
    <span className="relative shrink-0">
      <ProviderTile provider={provider} name={name} group={group} size={size} />
      <span className="absolute -right-1.25 -bottom-1.25 flex size-4 items-center justify-center rounded-md border-2 border-background bg-success">
        <svg aria-hidden width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5L10 17L19 7" />
        </svg>
      </span>
    </span>
  );
}

/** "● Connected": a 6px dot and its word, green. */
export function StatusWord({ tone, children }: { tone: "success" | "warning" | "muted"; children: ReactNode }) {
  return (
    <span className={cn("flex items-center gap-1.25 text-xs font-medium", tone === "success" ? "text-success" : tone === "warning" ? "text-warning" : "text-muted-foreground")}>
      <span aria-hidden className={cn("size-1.5 rounded-full", tone === "success" ? "bg-success" : tone === "warning" ? "bg-warning" : "bg-border-focus")} />
      {children}
    </span>
  );
}
