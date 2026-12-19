import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Avatar, AvatarFallback, AvatarGroup, AvatarGroupCount } from "@otterflo/ui/components/avatar";
import { Badge } from "@otterflo/ui/components/badge";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { CheckmarkCircle02Icon, DashedLineCircleIcon, HugeiconsIcon, MoreHorizontalIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { catalogQuery, teamPluginsQuery, useRemoveTeamPlugin, useSetTeamPlugin } from "./api";
import { useConnecting } from "./connecting";
import { ruleSummary } from "./format";
import { ProviderTile } from "./provider-tile";
import { isSnoozed, snoozeNudge } from "./nudges";
import { connectedLine, MODE_LABEL, nudgeWords, placeLine } from "./teamspace";
import type { CatalogEntry, TeamPlugin, TeamPluginMode, TeamPluginNudge } from "./types";

/*
 * A teamspace's Plugins (contracts/plugins.md, "Teamspace plugins"; Paper "Teamspace plugins ·
 * Sales"): each provider the team uses, `shared` (one workspace account) or `each_person` (every
 * member's own), with the caller's own status, who connected, and the rules; a nudge for each
 * each-person provider the caller hasn't connected. The teamspace page (features/home) mounts
 * `TeamspacePlugins` where its `#plugins` is: the nudges, then the Plugins section. Sizes follow the
 * page's (17px section titles, 15px card names), as on the board.
 */

export function TeamspacePlugins({ teamId, teamName }: { teamId: string; teamName: string }) {
  const { workspace } = useActiveWorkspace();
  const team = useQuery(teamPluginsQuery(workspace.id, teamId));
  const catalog = useQuery(catalogQuery(workspace.id));
  const { start, dialogs } = useConnecting();
  const setMode = useSetTeamPlugin(workspace.id, teamId);
  const remove = useRemoveTeamPlugin(workspace.id, teamId);
  const [adding, setAdding] = useState(false);
  const data = team.data;
  const entryOf = (provider: string): CatalogEntry | undefined => catalog.data?.entries.find((entry) => entry.provider === provider);

  const connectOwn = (provider: string) => {
    const entry = entryOf(provider);
    // Each person connects their own here: never an account the team shares.
    if (entry) start(entry, { owner: "me", only: "me" });
  };
  const connectShared = (provider: string) => {
    const entry = entryOf(provider);
    if (entry) start(entry, { owner: "workspace", usedBy: [{ teamId, name: teamName, folder: null }] });
  };
  const change = (provider: string, mode: TeamPluginMode) =>
    setMode.mutate({ provider, mode }, { onError: () => toast.error(`Couldn't change how ${teamName} uses it. Try again.`) });

  const plugins = data?.plugins ?? [];
  const nudges = (data?.nudges ?? []).filter((nudge) => !isSnoozed(workspace.id, nudge));

  return (
    <>
      {nudges.length ? (
        <div className="flex flex-col gap-3">
          {nudges.map((nudge) => (
            <PluginNudge key={`${nudge.teamId}:${nudge.provider}`} nudge={nudge} group={entryOf(nudge.provider)?.group} onConnect={() => connectOwn(nudge.provider)} />
          ))}
        </div>
      ) : null}
      <section id="plugins" aria-labelledby="teamspace-plugins" className="flex min-w-0 scroll-mt-6 flex-col gap-3.5">
        <header className="flex min-h-6 flex-wrap items-center gap-2.5">
          <h2 id="teamspace-plugins" className="text-md font-semibold tracking-[-0.015em] text-foreground">
            Plugins
          </h2>
          <p className="min-w-0 flex-1 basis-44 text-sm text-muted-foreground">Only {teamName} can use these. Agents in other team folders can’t.</p>
          {data?.canManage ? (
            <Button variant="link" size="sm" className="h-auto p-0 text-[13px]" onClick={() => setAdding(true)}>
              Add a plugin
            </Button>
          ) : null}
        </header>
        {team.isPending ? (
          <Skeleton className="h-[148px] rounded-xl" />
        ) : !plugins.length ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-5 text-[13px] text-muted-foreground">
            {data?.canManage ? `No plugins in ${teamName} yet. Add one so its agents can use it.` : `No plugins in ${teamName} yet. An owner or admin adds them.`}
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-x-12 @3xl:grid-cols-2">
            {plugins.map((plugin) => (
              <TeamPluginCard
                key={plugin.provider}
                plugin={plugin}
                teamName={teamName}
                canManage={!!data?.canManage}
                onConnect={() => (plugin.mode === "each_person" ? connectOwn(plugin.provider) : connectShared(plugin.provider))}
                onMode={(mode) => change(plugin.provider, mode)}
                onRemove={() => remove.mutate(plugin.provider, { onError: () => toast.error(`Couldn't remove it from ${teamName}. Try again.`) })}
              />
            ))}
          </ul>
        )}
        <AddPluginDialog
          open={adding}
          teamName={teamName}
          entries={(catalog.data?.entries ?? []).filter((entry) => entry.kind === "account" && !plugins.some((plugin) => plugin.provider === entry.provider))}
          onClose={() => setAdding(false)}
          onAdd={(provider, mode) => {
            setAdding(false);
            setMode.mutate(
              { provider, mode },
              {
                onSuccess: () => (mode === "shared" ? connectShared(provider) : undefined),
                onError: () => toast.error(`Couldn't add it to ${teamName}. Try again.`),
              },
            );
          }}
        />
        {dialogs}
      </section>
    </>
  );
}

/** "Sales uses Gmail. Connect yours?" with Connect and Not now (7 days on this device). */
export function PluginNudge({ nudge, group, onConnect }: { nudge: TeamPluginNudge; group?: CatalogEntry["group"]; onConnect: () => void }) {
  const { workspace } = useActiveWorkspace();
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  const words = nudgeWords(nudge);
  return (
    <div role="status" className="flex flex-wrap items-center gap-3.5 rounded-xl bg-sidebar px-4 py-3">
      <ProviderTile provider={nudge.provider} name={nudge.providerName} group={group} size={32} />
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <p className="text-sm font-semibold wrap-anywhere text-foreground">{words.title}</p>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{words.body}</p>
      </div>
      <Button onClick={onConnect}>{nudge.reminder ? "Sign in again" : `Connect ${nudge.providerName}`}</Button>
      <Button
        variant="ghost"
        onClick={() => {
          snoozeNudge(workspace.id, nudge);
          setHidden(true);
        }}
      >
        Not now
      </Button>
    </div>
  );
}

function TeamPluginCard({
  plugin,
  teamName,
  canManage,
  onConnect,
  onMode,
  onRemove,
}: {
  plugin: TeamPlugin;
  teamName: string;
  canManage: boolean;
  onConnect: () => void;
  onMode: (mode: TeamPluginMode) => void;
  onRemove: () => void;
}) {
  const each = plugin.mode === "each_person";
  const you = plugin.yourStatus;
  const shared = plugin.accounts[0] ?? null;
  return (
    <li className={cn("flex min-w-0 flex-col gap-2.5 border-t border-border py-4", !plugin.available && "opacity-60")}>
      <div className="flex items-center gap-2.5">
        <ProviderTile provider={plugin.provider} name={plugin.providerName} group={plugin.group} size={28} />
        <h3 title={plugin.providerName} className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{plugin.providerName}</h3>
        <Badge variant={each ? "secondary" : "tint"}>{MODE_LABEL[plugin.mode]}</Badge>
        {canManage ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${plugin.providerName} options`} />}>
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup value={plugin.mode} onValueChange={(value) => onMode(value as TeamPluginMode)}>
                <DropdownMenuRadioItem value="each_person">Each person connects their own</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="shared">One shared account</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onRemove}>
                Remove from {teamName}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {each ? (
        <p className="flex min-w-0 items-center gap-1.5 text-[13px] leading-[19px] text-foreground">
          {you?.status === "connected" ? (
            <>
              <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} className="size-3.5 shrink-0 text-success" />
              <span className="truncate">You: {you.name ?? you.handle}</span>
            </>
          ) : (
            <>
              <HugeiconsIcon icon={DashedLineCircleIcon} strokeWidth={2} className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate text-muted-foreground">You: {you?.status === "needs_reconnect" ? `${you.name ?? you.handle} needs reconnecting` : "not connected"}</span>
              <span aria-hidden className="text-muted-foreground">·</span>
              <Button variant="link" size="sm" className="h-auto p-0 text-[13px]" onClick={onConnect} disabled={!plugin.available}>
                {you?.status === "needs_reconnect" ? "Reconnect" : "Connect"}
              </Button>
            </>
          )}
        </p>
      ) : shared ? (
        <p className="flex min-w-0 items-center gap-1.5 text-[13px] leading-[19px] text-foreground">
          <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} className="size-3.5 shrink-0 text-success" />
          <span className="truncate">
            {shared.name ?? shared.handle} · {placeLine(teamName, shared.folder)}
            {plugin.accounts.length > 1 ? ` and ${plugin.accounts.length - 1} more` : ""}
          </span>
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-[13px] leading-[19px] text-muted-foreground">
          No account yet
          {canManage ? (
            <>
              <span aria-hidden>·</span>
              <Button variant="link" size="sm" className="h-auto p-0 text-[13px]" onClick={onConnect} disabled={!plugin.available}>
                Connect one for {teamName}
              </Button>
            </>
          ) : null}
        </p>
      )}
      {each ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <AvatarGroup>
            {plugin.connectedMembers.slice(0, 4).map((person) => (
              <Avatar key={person.userId} size="sm" title={person.name}>
                <AvatarFallback>{initials(person.name)}</AvatarFallback>
              </Avatar>
            ))}
            {plugin.connectedMembers.length > 4 ? <AvatarGroupCount>+{plugin.connectedMembers.length - 4}</AvatarGroupCount> : null}
          </AvatarGroup>
          <span>{connectedLine(plugin)}</span>
        </div>
      ) : plugin.connectedBy ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Avatar size="sm">
            <AvatarFallback>{initials(plugin.connectedBy.name)}</AvatarFallback>
          </Avatar>
          <span className="truncate">Connected by {plugin.connectedBy.name}</span>
        </div>
      ) : (
        <p className="truncate text-xs text-muted-foreground">Shared with everyone in {teamName}</p>
      )}
      <p className="text-xs text-muted-foreground">{plugin.available ? ruleSummary(plugin.rules) : "Not available on this server now"}</p>
    </li>
  );
}

function AddPluginDialog({
  open,
  teamName,
  entries,
  onClose,
  onAdd,
}: {
  open: boolean;
  teamName: string;
  entries: CatalogEntry[];
  onClose: () => void;
  onAdd: (provider: string, mode: TeamPluginMode) => void;
}) {
  const [provider, setProvider] = useState<string | null>(null);
  const [mode, setMode] = useState<TeamPluginMode>("each_person");
  const chosen = provider ?? entries[0]?.provider ?? null;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a plugin to {teamName}</DialogTitle>
          <DialogDescription>Agents working in {teamName} can use it. Agents in other team folders can’t.</DialogDescription>
        </DialogHeader>
        {entries.length ? (
          <div className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
            {entries.map((entry) => (
              <button
                key={entry.provider}
                type="button"
                onClick={() => setProvider(entry.provider)}
                aria-pressed={chosen === entry.provider}
                className={cn("flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm text-foreground hover:bg-accent", chosen === entry.provider && "bg-tint")}
              >
                <ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={18} />
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Every plugin this server can connect is on {teamName} already.</p>
        )}
        <RadioGroup value={mode} onValueChange={(value) => setMode(value as TeamPluginMode)} className="gap-2">
          <label className="flex items-start gap-2 text-sm text-foreground">
            <RadioGroupItem value="each_person" className="mt-0.5" />
            <span>
              Each person connects their own
              <span className="block text-xs text-muted-foreground">Agents work as the person they act for. Only that person sees what they read.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <RadioGroupItem value="shared" className="mt-0.5" />
            <span>
              One shared account
              <span className="block text-xs text-muted-foreground">You connect it now, and everyone in {teamName} uses it.</span>
            </span>
          </label>
        </RadioGroup>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!chosen} onClick={() => chosen && onAdd(chosen, mode)}>
            Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
