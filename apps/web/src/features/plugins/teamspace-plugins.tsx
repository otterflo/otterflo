import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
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
import { ListRow } from "@otterflo/ui/components/list-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { RadioGroup } from "@otterflo/ui/components/radio-group";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { Add01Icon, Delete02Icon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import { useView } from "@/lib/theme/view";
import { catalogQuery, teamPluginsQuery, useRemoveTeamPlugin, useSetTeamPlugin } from "./api";
import { useConnecting } from "./connecting";
import { FindField, Notice } from "./discover/page-bits";
import { discoverAt } from "./discover/routes";
import { matchesQuery } from "./home";
import { ProviderTile } from "./provider-tile";
import { isSnoozed, snoozeNudge } from "./nudges";
import { MODE_LABEL, nudgeWords, teamPluginRow } from "./teamspace";
import type { CatalogEntry, TeamPlugin, TeamPluginMode, TeamPluginNudge } from "./types";
import { WayCard } from "./window-parts";

/*
 * A team folder's Plugins, on its page: the apps its agents can use, a row each, `shared` (one account)
 * or `each_person` (everyone's own), with how the reader stands and what is left to do; before them a
 * box for each app the reader hasn't connected theirs of.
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
      <section id="plugins" aria-labelledby="teamspace-plugins" className="flex min-w-0 scroll-mt-6 flex-col">
        <SectionTitle
          id="teamspace-plugins"
          action={
            data?.canManage ? (
              <Button variant="ghost" onClick={() => setAdding(true)}>
                <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" />
                Add a plugin
              </Button>
            ) : null
          }
        >
          Plugins
        </SectionTitle>
        {team.isPending ? (
          <Skeleton className="h-[148px] rounded-xl" />
        ) : team.isError ? (
          <Notice
            broken
            action={
              <Button variant="outline" onClick={() => void team.refetch()}>
                Try again
              </Button>
            }
          >
            The plugins of {teamName} didn’t load. {failureText(team.error, "Try again in a moment.")}
          </Notice>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {plugins.length
                ? `Agents use these for work in ${teamName}, and in no other team folder.`
                : data?.canManage
                  ? `No plugins in ${teamName} yet. Add one so its agents can use it.`
                  : `No plugins in ${teamName} yet. An owner or admin adds them.`}
            </p>
            {plugins.length ? (
              <ul className="@container/page pt-1.5">
                {plugins.map((plugin) => (
                  <TeamPluginLine
                    key={plugin.provider}
                    plugin={plugin}
                    teamName={teamName}
                    canManage={!!data?.canManage}
                    onConnect={() => (plugin.mode === "each_person" ? connectOwn(plugin.provider) : connectShared(plugin.provider))}
                    onMode={(mode) => change(plugin.provider, mode)}
                    onRemove={() => remove.mutate(plugin.provider, { onError: () => toast.error(`Couldn’t remove it from ${teamName}. Try again.`) })}
                  />
                ))}
              </ul>
            ) : null}
          </>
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
function PluginNudge({ nudge, group, onConnect }: { nudge: TeamPluginNudge; group?: CatalogEntry["group"]; onConnect: () => void }) {
  const { workspace } = useActiveWorkspace();
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  const words = nudgeWords(nudge);
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3.5 gap-y-3 rounded-xl bg-muted px-5 py-4">
      <ProviderTile provider={nudge.provider} name={nudge.providerName} group={group} size={32} />
      <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
        <p className="text-sm font-medium wrap-anywhere">{words.title}</p>
        <p className="text-sm text-muted-foreground">{words.body}</p>
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          onClick={() => {
            snoozeNudge(workspace.id, nudge);
            setHidden(true);
          }}
        >
          Not now
        </Button>
        <Button variant="outline" onClick={onConnect}>
          {nudge.reminder ? "Sign in again" : `Connect ${nudge.providerName}`}
        </Button>
      </div>
    </div>
  );
}

/** One app the team uses. It leads to the account, or to the app while the reader has none. */
function TeamPluginLine({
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
  const { me } = useActiveWorkspace();
  const row = teamPluginRow(plugin, teamName, me.user.id, canManage, useView() === "detailed");
  return (
    <li>
      <ListRow
        title={row.title}
        picture={<ProviderTile provider={plugin.provider} group={plugin.group} size={28} />}
        note={row.note}
        className={plugin.available ? undefined : "faded"}
        render={<Link {...(row.account ? at.pluginAccount(row.account) : discoverAt.app(plugin.provider))} />}
        tags={
          <>
            {row.act ? (
              <Button variant="outline" size="sm" aria-label={row.act === "again" ? `Sign in to ${plugin.providerName} again` : `Connect ${plugin.providerName}`} onClick={onConnect}>
                {row.act === "again" ? "Sign in again" : plugin.mode === "shared" ? `Connect one for ${teamName}` : "Connect yours"}
              </Button>
            ) : row.broken ? (
              <Tag tone="red">Sign in again</Tag>
            ) : null}
            <Tag tone="gray">{MODE_LABEL[plugin.mode]}</Tag>
          </>
        }
        menu={
          canManage ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<RowButton label={`More for ${plugin.providerName}`} />} />
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuRadioGroup value={plugin.mode} onValueChange={(value) => onMode(value as TeamPluginMode)}>
                  <DropdownMenuRadioItem value="each_person">Each person connects their own</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="shared">One shared account</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={onRemove}>
                  <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
                  Remove from {teamName}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />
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
  const [query, setQuery] = useState("");
  const found = entries.filter((entry) => matchesQuery([entry.name, entry.provider], query));
  // What is picked stays picked only while it is in sight.
  const chosen = found.some((entry) => entry.provider === provider) ? provider : null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      onOpenChangeComplete={(isOpen) => {
        if (isOpen) return;
        setProvider(null);
        setQuery("");
        setMode("each_person");
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a plugin to {teamName}</DialogTitle>
          <DialogDescription>Agents use it for work in {teamName}, and in no other team folder.</DialogDescription>
        </DialogHeader>
        {entries.length ? (
          <div className="flex min-w-0 flex-col gap-2">
            <FindField label="Find an app" placeholder="Find an app" value={query} onChange={setQuery} />
            <div role="group" aria-label="Apps" className="-mx-1 flex h-56 flex-col gap-0.5 overflow-y-auto p-1">
              {found.map((entry) => (
                <button
                  key={entry.provider}
                  type="button"
                  aria-pressed={chosen === entry.provider}
                  onClick={() => setProvider(entry.provider)}
                  className={cn("flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent", chosen === entry.provider && "bg-selected hover:bg-selected focus-visible:bg-selected-hover")}
                >
                  <ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={20} />
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                  {chosen === entry.provider ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" /> : null}
                </button>
              ))}
              {found.length ? null : <p className="px-2 py-3 text-sm text-muted-foreground">No app here has that name.</p>}
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Every plugin this server can connect is on {teamName} already.</p>
        )}
        {entries.length ? (
          <RadioGroup value={mode} onValueChange={(value) => setMode(value as TeamPluginMode)} aria-label="Whose account" className="grid gap-2 sm:grid-cols-2">
            <WayCard value="each_person" title="Each person signs in" line="Agents work as whoever asked, and see only what they can." />
            <WayCard value="shared" title="One shared account" line={`You sign in next. Everyone in ${teamName} uses it.`} />
          </RadioGroup>
        ) : null}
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
