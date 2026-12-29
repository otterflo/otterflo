import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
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
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { ListRow } from "@otterflo/ui/components/list-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { AiChat02Icon, Delete02Icon, Folder01Icon, HugeiconsIcon, Notification01Icon, Unlink01Icon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { usePointedAt } from "@/features/chats/beside/about";
import { bringChat } from "@/features/chats/beside/moves";
import { AskFirst } from "@/features/empty/ask-first";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { menuIcon } from "@/features/icons/drawings";
import { useDisconnectAccount, useRemind } from "./api";
import { connectedGroups, itemActions, itemFacts, itemPlace, itemTag, itemTarget, weekWords, type ConnectedItem } from "./connected";
import { ProviderTile } from "./provider-tile";
import { BROWSE_ALL } from "./side-panel";

/**
 * What is connected, a row each: whose account it is, the team folders that use it and how much this
 * week, with what needs a person first. One team folder's when `team` is given. ··· reminds the people
 * who have to sign in again, and takes away what nobody uses (owners and admins).
 */
export function ConnectedList({ items, team, query, onClearQuery }: { items: readonly ConnectedItem[]; team: Team | null; query: string; onClearQuery: () => void }) {
  const { me, workspace } = useActiveWorkspace();
  const manage = workspace.role !== "member";
  const teams = useQuery(teamsQuery(workspace.id)).data;
  const groups = connectedGroups(items, team, query);

  const [askedKey, setAskedKey] = useState<string | null>(null);
  const asked = items.find((item) => item.key === askedKey);
  usePointedAt(
    asked && (asked.kind === "account" || asked.kind === "database")
      ? { kind: asked.kind, id: asked.plugin.id, label: asked.name, placeholder: `Ask about ${asked.name}`, onClear: () => setAskedKey(null) }
      : null,
  );
  const [ending, setEnding] = useState<ConnectedItem | null>(null);
  const [asking, setAsking] = useState(false);
  const remind = useReminder(workspace.id);

  if (groups.length === 0) return query.trim() ? <NothingFound onClear={onClearQuery} /> : <NothingConnected team={team} />;

  const row = (item: ConnectedItem) => {
    const tag = itemTag(item, manage);
    // In one team folder the heading says it already, but for one that other folders use too.
    const place = team && (item.everyone || item.teams.length < 2) ? null : itemPlace(item);
    const can = itemActions(item, manage);
    const ask = () => {
      setAskedKey(item.key === askedKey ? null : item.key);
      if (item.key !== askedKey) bringChat();
    };
    return (
      <li key={item.key} data-connected={item.key}>
        <ListRow
          title={item.name}
          picture={<ProviderTile provider={item.provider} group={item.group} connectedDatabase={item.kind === "database"} size={28} />}
          note={itemFacts(item, me.user.id)}
          tags={
            tag ? (
              <Tag tone={tag.tone} title={tag.title}>
                {tag.label}
              </Tag>
            ) : null
          }
          place={place ? { name: place.name, icon: place.everyone ? UserMultipleIcon : place.teamId ? <TeamFolderSquare team={teams?.find((each) => each.id === place.teamId)} size={14} /> : Folder01Icon } : undefined}
          // Without a number it keeps the number's room, so its folder stands under the others.
          time={weekWords(item) ?? (place ? "\u00a0" : undefined)}
          pointed={item.key === askedKey}
          // Of somebody else's own account there is only this row: it has no page for anyone but them.
          render={item.owner === "theirs" ? undefined : <Link {...itemTarget(item)} />}
          onAsk={can.ask ? ask : undefined}
          menu={
            can.ask || can.remind || can.remove || can.disconnect ? (
              <DropdownMenu>
                <DropdownMenuTrigger render={<RowButton label={`More for ${item.name}`} />} />
                <DropdownMenuContent align="end" className="w-52">
                  {can.ask ? (
                    <DropdownMenuItem onClick={ask}>
                      <HugeiconsIcon icon={AiChat02Icon} strokeWidth={1.5} />
                      Ask about this
                    </DropdownMenuItem>
                  ) : null}
                  {can.remind ? (
                    <DropdownMenuItem onClick={() => remind(item)}>
                      <HugeiconsIcon icon={Notification01Icon} strokeWidth={1.5} />
                      Remind them to sign in
                    </DropdownMenuItem>
                  ) : null}
                  {can.remove || can.disconnect ? (
                    <>
                      {can.ask || can.remind ? <DropdownMenuSeparator /> : null}
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => {
                          setEnding(item);
                          setAsking(true);
                        }}
                      >
                        <HugeiconsIcon icon={can.remove ? Delete02Icon : Unlink01Icon} strokeWidth={1.5} />
                        {can.remove ? "Remove" : "Disconnect"}
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : undefined
          }
        />
      </li>
    );
  };

  return (
    <>
      {groups.map((group, index) => (
        <section key={group.id} aria-label={group.title} className={index === 0 ? "pt-5" : "pt-6"}>
          <SectionTitle note={group.items.length}>{group.title}</SectionTitle>
          <ul>{group.items.map(row)}</ul>
        </section>
      ))}
      {ending ? <EndDialog item={ending} open={asking} onOpenChange={setAsking} /> : null}
    </>
  );
}

function useReminder(workspaceId: string) {
  const remind = useRemind(workspaceId);
  return (item: ConnectedItem) =>
    remind.mutate(item.provider, {
      onSuccess: ({ reminded }) =>
        toast.success(reminded ? `Reminded ${reminded} ${reminded === 1 ? "person" : "people"}` : "Nobody needs a reminder now", {
          description: reminded ? `They'll see a nudge to sign in to ${item.providerName} again.` : undefined,
        }),
      onError: (error) => toast.error("Couldn't remind them", { description: failureText(error, "Try again in a moment.") }),
    });
}

/** Asks before an account that nobody uses, or someone else's own, stops working for agents. */
function EndDialog({ item, open, onOpenChange }: { item: ConnectedItem; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { workspace } = useActiveWorkspace();
  const disconnect = useDisconnectAccount(workspace.id);
  const unused = item.owner === "workspace";
  if (item.kind !== "account") return null;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{unused ? `Remove ${item.name}?` : `Disconnect ${item.name}?`}</AlertDialogTitle>
          <AlertDialogDescription>{unused ? "Nobody used it in 30 days. " : ""}Agents stop using it now, and routines that need it pause.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            loading={disconnect.isPending}
            onClick={() =>
              disconnect.mutate(item.plugin.id, {
                onSuccess: () => onOpenChange(false),
                onError: (error) => toast.error(unused ? "Couldn't remove it" : "Couldn't disconnect it", { description: failureText(error, "Try again in a moment.") }),
              })
            }
          >
            {unused ? "Remove" : "Disconnect"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function NothingFound({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState
      title="Nothing connected by that name"
      action={
        <Button variant="outline" size="page" onClick={onClear}>
          Clear search
        </Button>
      }
      className="flex-none pt-24"
    />
  );
}

function NothingConnected({ team }: { team: Team | null }): ReactNode {
  const navigate = useNavigate();
  return (
    <EmptyState
      icon={<ColorIcon name={menuIcon("plugins")} size={72} />}
      title={team ? `Nothing is connected in ${team.name} yet` : "Nothing is connected yet"}
      note="Pick an app, and agents can use it under your rules."
      ask={<AskFirst words="Sum up my unread email" focusId={team?.rootId} />}
      action={
        <Button variant="outline" size="page" onClick={() => void navigate(BROWSE_ALL)}>
          Browse all apps
        </Button>
      }
      className="flex-none pt-16"
    />
  );
}

/** As high as the rows that come. */
export function ConnectedLoading() {
  return (
    <div role="status" aria-label="Loading what is connected" className="flex flex-col pt-12">
      {[52, 40, 60, 46].map((width) => (
        <div key={width} className="flex h-[54px] items-center gap-3">
          <span className="size-7 shrink-0 animate-pulse rounded-[7px] bg-muted" />
          <span className="flex flex-1 flex-col gap-2">
            <span className="h-3 animate-pulse rounded bg-muted" style={{ width: `${width}%` }} />
            <span className="h-2.5 w-1/4 animate-pulse rounded bg-muted" />
          </span>
        </div>
      ))}
    </div>
  );
}
