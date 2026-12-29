import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DiffFileSummary, DiffStats } from "@otterflo/diff";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { ArrowUpRight01Icon, HistoryIcon, HugeiconsIcon, Undo02Icon } from "@otterflo/ui/lib/icons";
import { changeTags, ChangeTags } from "@/features/changes/change-tags";
import { openHere } from "@/features/chats/item-cards/item-card";
import { changeItem, useOnPage, type CardLink, type WorkOf } from "@/features/code/change-item";
import { CopyLinkItem } from "@/features/code/menu-items";
import { useMeEvent, useMeEventsConnected } from "@/lib/live/me-events";
import type { OpenItem } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import { chatBranchesQuery } from "../api";
import { plural, repoName } from "../format";
import { applyChangesUpdated, changesKeys, runChangesQuery } from "./api";
import type { GitChangesEvent, GithubChangesUpdated, MoreFiles, TurnRepoChanges, TurnUndo } from "./types";
import { UndoStateLine, UndoTurnDialog } from "./undo";
import { undone } from "./words";

/*
 * What an agent's turn changed in a repo, under its answer in a chat (contracts/git-changes.md, "Web
 * surfaces"): one card for each repo, "3 files changed" with its lines. It opens the change they are
 * part of, in Code beside the chat, or their own lines when the change is there already. Its menu has
 * both, and undoes them. Under it, how an undo went.
 */

/** What a card shows of one repo: the run event's, or the API's fuller row. */
export interface TurnRepoSummary {
  mountId: string;
  repo: string;
  path: string;
  branch: string;
  baseBranch: string;
  stats: DiffStats;
  files: readonly DiffFileSummary[];
  moreFiles: MoreFiles;
  undo?: TurnUndo | null;
}

type CardRepo = TurnRepoSummary & Partial<Pick<TurnRepoChanges, "canUndo" | "pushed" | "commitCount">>;

/** The run's repos per turn: the API's rows where it answered, the events' for the rest, by turn. */
export function mergeTurnRepos(
  events: readonly GitChangesEvent[],
  rest: readonly { turn: number; repos: readonly TurnRepoChanges[] }[] | undefined,
): Array<{ turn: number; repo: CardRepo }> {
  const out = new Map<string, { turn: number; repo: CardRepo }>();
  for (const event of events) out.set(`${event.turn}:${event.mountId}`, { turn: event.turn, repo: event });
  for (const turn of rest ?? []) for (const repo of turn.repos) out.set(`${turn.turn}:${repo.mountId}`, { turn: turn.turn, repo });
  return [...out.values()].sort((a, b) => a.turn - b.turn || a.repo.repo.localeCompare(b.repo.repo));
}

/** Under a chat answer: what each of the run's turns changed, live from its events. */
export function RunChangesSummary({
  runId,
  chatId,
  events,
  personId,
  viewerId,
}: {
  runId: string;
  chatId: string | null;
  events: readonly GitChangesEvent[];
  /** The run's person: only they undo its changes, and fix an undo. */
  personId: string | null;
  viewerId: string;
}) {
  const queryClient = useQueryClient();
  const live = useMeEventsConnected();
  const rest = useQuery({ ...runChangesQuery(runId, { poll: !live }), enabled: events.length > 0 });
  const opener = useOpenItem();
  const onPage = useOnPage();
  // The branches the chat's own strip reads: they know the pull request. Without them the page finds it.
  const branches = useQuery({ ...chatBranchesQuery(chatId ?? ""), enabled: false }).data;
  // A new turn's event: read the run's rows again (its undo and whether it may be undone).
  useEffect(() => {
    if (events.length) void queryClient.invalidateQueries({ queryKey: changesKeys.run(runId) });
  }, [events.length, runId, queryClient]);
  useMeEvent<GithubChangesUpdated>("github.changes.updated", (event) => {
    if (event.runId === runId || (chatId && event.chatId === chatId)) applyChangesUpdated(queryClient, event);
  });

  const cards = useMemo(() => mergeTurnRepos(events, rest.data?.turns), [events, rest.data]);
  if (cards.length === 0) return null;
  const several = new Set(cards.map(({ repo }) => repo.mountId)).size > 1;
  const chat = chatId ?? rest.data?.chatId;
  const from: WorkOf | null = chat ? { chatId: chat } : rest.data?.taskId ? { taskId: rest.data.taskId } : null;
  const linkTo = (item: OpenItem): CardLink => ({ href: opener.href(item, { chat }), onOpen: () => opener.open(item, { chat }), address: opener.href(item) });
  return (
    <div className="flex min-w-0 flex-col gap-2" data-slot="run-changes">
      {cards.map(({ turn, repo }) => {
        const branch = { mountId: repo.mountId, path: repo.path, pullRequest: branches?.find(({ mountId }) => mountId === repo.mountId)?.pullRequest ?? null };
        return (
          <TurnChangesCard
            key={`${turn}:${repo.mountId}`}
            repo={repo}
            runId={runId}
            turn={turn}
            named={several}
            canAct={personId !== null && personId === viewerId}
            links={from && { change: linkTo(changeItem(branch, from)), lines: linkTo(changeItem(branch, from, { turn: { runId, turn } })) }}
            onPage={from !== null && onPage(branch, from)}
          />
        );
      })}
    </div>
  );
}

export interface TurnChangesCardProps {
  repo: CardRepo;
  runId: string;
  turn: number;
  /** Says which repo: the answer changed more than one. */
  named?: boolean;
  /** The run's person: they undo, and fix an undo or try it again. */
  canAct?: boolean;
  /** The change, and this turn's lines in it. Null until it is known whose work it is: then the card only says what happened. */
  links?: { change: CardLink; lines: CardLink } | null;
  /** The change is on the page beside the chat. */
  onPage?: boolean;
}

export function TurnChangesCard({ repo, runId, turn, named = false, canAct = false, links = null, onPage = false }: TurnChangesCardProps) {
  const [asking, setAsking] = useState(false);
  const { files, additions, deletions } = repo.stats;
  const title = `${plural(files, "file")} changed`;
  const mayUndo = canAct && !repo.undo && repo.canUndo?.allowed === true;
  const main = links && (onPage ? links.lines : links.change);
  return (
    <div data-slot="turn-changes-card" data-change-card="repo" className="flex min-w-0 flex-col gap-1.5">
      <ThingCard
        icon={<ColorIcon name="code" size={16} />}
        title={title}
        note={named ? repoName(repo.repo) : undefined}
        // Undone lines aren't in the code anymore: the line under the card says so.
        tags={undone(repo.undo) ? undefined : <ChangeTags className="gap-2.5" tags={changeTags({ changes: { added: additions, removed: deletions, files } })} />}
        render={main ? <a href={main.href} title={`${repo.repo}, ${repo.branch}`} onClick={(event) => openHere(event, main.onOpen)} /> : undefined}
        menu={
          links ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<RowButton label={`More for ${title}`} />} />
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onClick={links.change.onOpen}>
                  <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} />
                  Open
                </DropdownMenuItem>
                <DropdownMenuItem onClick={links.lines.onOpen}>
                  <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} />
                  See what changed
                </DropdownMenuItem>
                {mayUndo ? (
                  <DropdownMenuItem onClick={() => setAsking(true)}>
                    <HugeiconsIcon icon={Undo02Icon} strokeWidth={1.5} />
                    Undo
                  </DropdownMenuItem>
                ) : null}
                <CopyLinkItem address={() => new URL(links.change.address, window.location.origin).href} />
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />
      {repo.undo ? <UndoStateLine undo={repo.undo} target={{ runId, turn, mountId: repo.mountId, repo: repo.repo }} canAct={canAct} className="px-1" /> : null}
      {mayUndo ? (
        <UndoTurnDialog target={{ runId, turn, mountId: repo.mountId, repo: repo.repo, branch: repo.branch, files }} mode={repo.canUndo?.mode ?? null} open={asking} onOpenChange={setAsking} />
      ) : null}
    </div>
  );
}
