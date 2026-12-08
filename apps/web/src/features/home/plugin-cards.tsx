import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Avatar, AvatarFallback, AvatarGroup } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { CheckmarkCircle02Icon, HugeiconsIcon, MoreHorizontalIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useStoredState } from "@/lib/local-storage";
import { initials } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { ruleSummary } from "@/features/plugins/format";
import { catalogQuery } from "@/features/plugins/api";
import { ProviderTile } from "@/features/plugins/provider-tile";
import {
  connectedLine,
  modeLabel,
  nudgeShows,
  nudgeTitle,
  sharedAccountLine,
  teamPluginKeys,
  teamPluginsApi,
  type TeamPlugin,
  type TeamPluginMode,
  type TeamPluginNudge,
  type TeamPlugins,
} from "./team-plugins";

/*
 * A teamspace's plugins (3SGX-0; contracts/plugins.md, "Teamspace plugins", "On screen"): the
 * "connect yours" nudge for a member who hasn't connected a provider the team uses each person's
 * own of, and a card per plugin with its mode chip (Shared or Each person), the reader's own status,
 * how many members connected, its rules and who connected it. Owners and admins add a plugin, and
 * change or remove one from its ··· menu.
 */

const isSnoozes = (value: unknown): value is Record<string, number> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.values(value as object).every((each) => typeof each === "number");

/** Connecting the person's own account of a provider: Plugins' Connect with "Only me" picked. */
function useConnectOwn() {
  const navigate = useNavigate();
  return (provider: string) => void navigate({ ...at.plugins(), search: { connect: provider, owner: "me" } as never });
}

export function PluginNudges({ workspaceId, nudges, teamName }: { workspaceId: string; nudges: readonly TeamPluginNudge[]; teamName: string }) {
  const [snoozed, setSnoozed] = useStoredState<Record<string, number>>(`otterflo.home.nudges.${workspaceId}`, {}, isSnoozes);
  const connect = useConnectOwn();
  const now = Date.now();
  const shown = nudges.filter((nudge) => nudgeShows(snoozed[`${nudge.teamId}:${nudge.provider}`], now));
  if (!shown.length) return null;
  return (
    <div className="flex flex-col gap-3">
      {shown.map((nudge) => (
        <div key={`${nudge.teamId}:${nudge.provider}`} className="flex items-center gap-3.5 rounded-xl border border-border bg-sidebar px-4 py-3">
          <ProviderTile provider={nudge.provider} name={nudge.providerName} size={32} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm font-semibold text-foreground">{nudgeTitle(nudge, nudge.teamName || teamName)}</span>
            <span className="text-[13px] leading-[19px] text-muted-foreground">Each person uses their own here, so agents can draft and send as you. Only you see what they read.</span>
          </span>
          <Button onClick={() => connect(nudge.provider)}>Connect {nudge.providerName}</Button>
          <Button variant="ghost" onClick={() => setSnoozed((previous) => ({ ...previous, [`${nudge.teamId}:${nudge.provider}`]: Date.now() }))}>
            Not now
          </Button>
        </div>
      ))}
    </div>
  );
}

function People({ people }: { people: ReadonlyArray<{ userId: string; name: string }> }) {
  if (!people.length) return null;
  return (
    <AvatarGroup className="shrink-0">
      {people.slice(0, 5).map((person) => (
        <Avatar key={person.userId} size="sm" aria-label={person.name}>
          <AvatarFallback>{initials(person.name)}</AvatarFallback>
        </Avatar>
      ))}
    </AvatarGroup>
  );
}

function PluginCard({
  plugin,
  teamName,
  teamMembers,
  canManage,
  onMode,
  onRemove,
}: {
  plugin: TeamPlugin;
  teamName: string;
  teamMembers: number | null;
  canManage: boolean;
  onMode: (mode: TeamPluginMode) => void;
  onRemove: () => void;
}) {
  const connect = useConnectOwn();
  const each = plugin.mode === "each_person";
  const your = plugin.yourStatus;
  const account = plugin.accounts[0];
  const count = connectedLine(plugin, teamMembers);
  const rules = ruleSummary(plugin.rules);
  return (
    <li className={cn("flex min-w-0 flex-col gap-3 rounded-xl border border-border p-4", !plugin.available && "opacity-60")}>
      <span className="flex min-w-0 items-center gap-2.5">
        <ProviderTile provider={plugin.provider} name={plugin.providerName} size={28} />
        <span className="min-w-0 flex-1 truncate text-[15px] leading-5 font-semibold text-foreground">{plugin.providerName}</span>
        <span className={cn("flex h-5 shrink-0 items-center rounded-md px-1.5 text-[11px] font-semibold", each ? "bg-muted text-foreground" : "bg-tint text-tint-foreground")}>{modeLabel(plugin.mode)}</span>
        {canManage ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${plugin.providerName} options`} />}>
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {each ? (
                <DropdownMenuItem onClick={() => onMode("shared")}>Share one account instead</DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => onMode("each_person")}>Each person uses their own</DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onRemove}>
                Remove from {teamName}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-[13px] leading-[19px]">
        {!plugin.available ? (
          <span className="truncate text-muted-foreground">Not available on this server now</span>
        ) : each ? (
          your?.status === "connected" ? (
            <>
              <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-success" />
              <span className="truncate text-foreground">You: {your.handle ?? "connected"}</span>
            </>
          ) : your?.status === "needs_reconnect" ? (
            <>
              <span className="truncate text-warning">You: {your.handle ?? "your account"} needs a reconnect</span>
              <button type="button" onClick={() => connect(plugin.provider)} className="shrink-0 font-medium text-primary hover:underline">
                Reconnect
              </button>
            </>
          ) : (
            <>
              <span aria-hidden className="size-3.5 shrink-0 rounded-full border border-dashed border-muted-foreground" />
              <span className="truncate text-muted-foreground">You: not connected ·</span>
              <button type="button" onClick={() => connect(plugin.provider)} className="shrink-0 font-medium text-primary hover:underline">
                Connect
              </button>
            </>
          )
        ) : account ? (
          <>
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-success" />
            <span className="truncate text-foreground">
              {sharedAccountLine(account, teamName)}
              {plugin.accounts.length > 1 ? ` and ${plugin.accounts.length - 1} more` : ""}
            </span>
          </>
        ) : (
          <span className="truncate text-muted-foreground">No account connected yet</span>
        )}
      </span>
      <span className="h-px bg-border" />
      <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        {each ? (
          <>
            <People people={plugin.connectedMembers} />
            <span className="truncate">{count ?? "Each person connects their own"}</span>
          </>
        ) : plugin.connectedBy ? (
          <>
            <People people={[plugin.connectedBy]} />
            <span className="truncate">Connected by {plugin.connectedBy.name}</span>
          </>
        ) : (
          <span className="truncate">Shared with everyone in {teamName}</span>
        )}
      </span>
      {rules ? <span className="text-xs text-muted-foreground">{rules}</span> : null}
    </li>
  );
}

export function PluginCards({
  workspaceId,
  teamId,
  teamName,
  data,
  teamMembers,
  loading,
}: {
  workspaceId: string;
  teamId: string;
  teamName: string;
  data: TeamPlugins | null;
  teamMembers: number | null;
  loading: boolean;
}) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const canManage = Boolean(data?.canManage) && !data?.derived;
  const settle = () => void queryClient.invalidateQueries({ queryKey: teamPluginKeys.team(workspaceId, teamId) });
  const setMode = (provider: string, mode: TeamPluginMode) =>
    teamPluginsApi
      .setMode(workspaceId, teamId, provider, mode)
      .then(() => toast.success(mode === "each_person" ? "Each person uses their own now" : "One shared account now"))
      .catch((error: unknown) => toast.error("Couldn't change it", { description: error instanceof Error ? error.message : undefined }))
      .finally(settle);
  const remove = (plugin: TeamPlugin) =>
    teamPluginsApi
      .remove(workspaceId, teamId, plugin.provider)
      .then(() => toast.success(`Removed ${plugin.providerName} from ${teamName}`))
      .catch((error: unknown) => toast.error("Couldn't remove it", { description: error instanceof Error ? error.message : undefined }))
      .finally(settle);
  const plugins = data?.plugins ?? [];

  return (
    <section id="plugins" aria-labelledby="teamspace-plugins" className="flex scroll-mt-6 flex-col gap-3.5">
      <div className="flex min-h-6 items-center gap-2.5">
        <h2 id="teamspace-plugins" className="text-[17px] leading-6 font-semibold text-foreground">
          Plugins
        </h2>
        <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">Only {teamName} can use these. Agents in other teamspaces can't.</span>
        {canManage ? (
          <button type="button" onClick={() => setAdding(true)} className="shrink-0 text-[13px] font-medium text-primary outline-none hover:underline focus-visible:underline">
            Add a plugin
          </button>
        ) : null}
      </div>
      {loading ? (
        <div aria-busy="true" className="h-[148px] rounded-xl bg-muted" />
      ) : plugins.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-5 text-[13px] text-muted-foreground">
          {canManage ? `No plugins in ${teamName} yet. Add one so its agents can use it.` : `No plugins in ${teamName} yet. An owner or admin adds them.`}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
          {plugins.map((plugin) => (
            <PluginCard
              key={plugin.provider}
              plugin={plugin}
              teamName={teamName}
              teamMembers={data?.memberCount ?? teamMembers}
              canManage={canManage}
              onMode={(mode) => void setMode(plugin.provider, mode)}
              onRemove={() => void remove(plugin)}
            />
          ))}
        </ul>
      )}
      {canManage ? (
        <AddPluginDialog
          open={adding}
          workspaceId={workspaceId}
          teamName={teamName}
          taken={plugins.map((plugin) => plugin.provider)}
          onClose={() => setAdding(false)}
          onAdd={(provider, mode) => setMode(provider, mode).then(() => setAdding(false))}
        />
      ) : null}
    </section>
  );
}

/** Add a plugin (owners and admins): one of the catalog's account providers, and how the team uses it. */
function AddPluginDialog({
  open,
  workspaceId,
  teamName,
  taken,
  onClose,
  onAdd,
}: {
  open: boolean;
  workspaceId: string;
  teamName: string;
  taken: readonly string[];
  onClose: () => void;
  onAdd: (provider: string, mode: TeamPluginMode) => Promise<void>;
}) {
  const catalog = useQuery({ ...catalogQuery(workspaceId), enabled: open });
  const entries = (catalog.data?.entries ?? []).filter((entry) => entry.kind === "account" && !taken.includes(entry.provider));
  const [provider, setProvider] = useState<string | null>(null);
  const [mode, setMode] = useState<TeamPluginMode>("each_person");
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Add a plugin to {teamName}</DialogTitle>
          <DialogDescription>Only {teamName}'s agents can use it.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Select value={provider} onValueChange={(value) => setProvider(value as string | null)}>
            <SelectTrigger aria-label="Plugin" className="w-full">
              <SelectValue placeholder={catalog.isPending ? "Loading…" : "Pick a plugin"}>
                {(value: string | null) => entries.find((entry) => entry.provider === value)?.name ?? "Pick a plugin"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {entries.map((entry) => (
                <SelectItem key={entry.provider} value={entry.provider} disabled={!entry.available}>
                  <ProviderTile provider={entry.provider} name={entry.name} size={16} />
                  {entry.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <RadioGroup value={mode} onValueChange={(value) => setMode(value as TeamPluginMode)} aria-label="How the team uses it">
            <label className="flex items-start gap-2.5 text-sm">
              <RadioGroupItem value="each_person" className="mt-0.5" />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">Each person</span>
                <span className="text-xs text-muted-foreground">Everyone connects their own. Agents act as the person they work for, and only that person sees what they read.</span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-sm">
              <RadioGroupItem value="shared" className="mt-0.5" />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">Shared</span>
                <span className="text-xs text-muted-foreground">One workspace account the whole team uses. Connect it in Plugins and give it to {teamName}.</span>
              </span>
            </label>
          </RadioGroup>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!provider}
            loading={saving}
            onClick={() => {
              if (!provider) return;
              setSaving(true);
              void onAdd(provider, mode).finally(() => setSaving(false));
            }}
          >
            Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
