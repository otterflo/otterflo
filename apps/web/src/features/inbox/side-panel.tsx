import { useQuery } from "@tanstack/react-query";
import { Link, useMatchRoute, useNavigate, useSearch } from "@tanstack/react-router";
import { createContext, useContext, useState, type MouseEvent, type ReactNode } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { PanelItem } from "@otterflo/ui/components/panel-item";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { Tag } from "@otterflo/ui/components/tag";
import {
  AirplaneTakeOff01Icon,
  ArrowDown01Icon,
  ArrowUpRight01Icon,
  Cancel01Icon,
  FilterHorizontalIcon,
  HugeiconsIcon,
  SecurityCheckIcon,
  TickDouble02Icon,
  UserIcon,
} from "@otterflo/ui/lib/icons";
import { toast } from "@otterflo/ui/components/sonner";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { rowTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { useOwnChat } from "@/features/chats/beside/use-chat-beside";
import { errorText } from "@/features/chats/format";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { ActivitySidePanel } from "@/features/side-panel/activity-side-panel";
import { MoreRow } from "@/features/side-panel/chats-section";
import { PanelError, PanelLoading, PanelNote } from "@/features/side-panel/panel-state";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { TeamFolders, useHasTeamFolders } from "@/features/side-panel/team-folders";
import { IN_FLIGHT_PATH } from "@/features/swarms/in-flight-link";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { useCheckResults } from "./check-results";
import { countWords, doneShown, type InboxEntry } from "./inbox-list";
import { ItemFace, usePictures } from "./item-face";
import { focusItemPage, itemInAddress, openItemClock } from "./open-item";
import { resultInboxRows, type ResultRow } from "./result-rows";
import type { InboxSearch } from "./search";
import { JUST_YOU } from "./teams";
import { useInboxList, useInboxTeam, type InboxList } from "./use-inbox-list";
import { useLead } from "./use-lead";

/** What an address of the Inbox can say about its list. */
type ListSearch = Pick<InboxSearch, "show" | "done" | "from" | "team">;

interface Panel {
  list: InboxList;
  search: InboxSearch;
  /** The item on the page. None while another page of the Inbox shows. */
  openKey: string | null;
  /** What the list is narrowed to, in words. */
  narrowed: string | null;
  /**
   * The Inbox with something about its list changed. The first item of the new list opens, unless the
   * open one `stays`: it is in there too when the list only grows.
   */
  link: (change: ListSearch, stays?: boolean) => ReturnType<typeof at.inbox> & { search: (previous: Record<string, unknown>) => Record<string, unknown> };
}

const PanelContext = createContext<Panel | null>(null);

function usePanel(): Panel {
  const panel = useContext(PanelContext);
  if (!panel) throw new Error("The Inbox's sections are drawn in its side panel");
  return panel;
}

/**
 * The Inbox's side panel: what waits for the person, newest first, what they handled last, and the team
 * folders, where a click shows only that folder's. A click on a row opens it on the page and never
 * answers it. ··· has the other filters, In flight, and what is said of all results at once.
 */
export function InboxSidePanel() {
  const list = useInboxList();
  const search = useSearch({ strict: false }) as InboxSearch;
  const here = Boolean(useMatchRoute()({ ...at.inbox() }));
  const { chosen, team } = useInboxTeam();
  const from = search.from ? (list.senders.find((sender) => sender.id === search.from)?.label ?? search.from) : null;
  const words = [search.show === "approvals" ? "Approvals" : null, from, chosen === JUST_YOU ? "Just you" : team?.name].filter(Boolean);
  return (
    <PanelContext
      value={{
        list,
        search,
        openKey: here ? itemInAddress(search) : null,
        narrowed: words.join(", ") || null,
        link: (change, stays = false) => ({
          ...at.inbox(),
          search: (previous) => ({ ...(here ? previous : {}), ...change, ...(stays && here ? {} : { item: undefined, lead: undefined }) }),
        }),
      }}
    >
      <ActivitySidePanel activity="inbox" title={<span className="truncate">Inbox</span>} menu={(sectionItems) => <MenuItems sectionItems={sectionItems} />} sections={INBOX_SECTIONS} />
    </PanelContext>
  );
}

function MenuItems({ sectionItems }: { sectionItems: ReactNode }) {
  const { list, search, link } = usePanel();
  const navigate = useNavigate();
  const { chosen } = useInboxTeam();
  const pictures = usePictures();
  const { check } = useCheckResults();
  const results = list.waiting.flatMap(({ kind, item }) => (kind === resultInboxRows ? [(item as ResultRow).review] : []));
  const narrow = (change: ListSearch, on: boolean) => void navigate(link(change, !on));
  return (
    <>
      <DropdownMenuCheckboxItem checked={search.show === "approvals"} onCheckedChange={(on) => narrow({ show: on ? "approvals" : undefined }, on)}>
        <HugeiconsIcon icon={SecurityCheckIcon} strokeWidth={1.5} aria-hidden />
        Only approvals
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={chosen === JUST_YOU} onCheckedChange={(on) => narrow({ team: on ? JUST_YOU : undefined }, on)}>
        <HugeiconsIcon icon={UserIcon} strokeWidth={1.5} aria-hidden />
        Just you
      </DropdownMenuCheckboxItem>
      {list.senders.length ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <HugeiconsIcon icon={FilterHorizontalIcon} strokeWidth={1.5} aria-hidden />
            From
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-56">
            {list.senders.map(({ id, label, face, count }) => (
              <DropdownMenuCheckboxItem key={id} checked={search.from === id} onCheckedChange={(on) => narrow({ from: on ? id : undefined }, on)}>
                <ItemFace face={face} pictures={pictures} />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {count ? <span className="text-xs text-muted-foreground tabular-nums">{countWords(count)}</span> : null}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => void navigate(at.activity(IN_FLIGHT_PATH))}>
        <HugeiconsIcon icon={AirplaneTakeOff01Icon} strokeWidth={1.5} aria-hidden />
        In flight
      </DropdownMenuItem>
      {results.length ? (
        <DropdownMenuItem onClick={() => void check(results).catch((error) => toast.error("Couldn't mark them done", { description: errorText(error) }))}>
          <HugeiconsIcon icon={TickDouble02Icon} strokeWidth={1.5} aria-hidden />
          Mark all results done
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
      {sectionItems}
      <DropdownMenuSeparator />
      <RefreshMenuItem />
    </>
  );
}

/** What the list is narrowed to, where another section has a link. A click shows everything again. */
function Narrowed({ words }: { words: string }) {
  const { link } = usePanel();
  return (
    <Link
      {...link({ show: undefined, from: undefined, team: undefined }, true)}
      activeOptions={{ exact: true }}
      aria-label={`Only ${words}. Show everything`}
      className="flex max-w-[136px] min-w-0 items-center gap-1 outline-none"
    >
      <span className="truncate">{words}</span>
      <IconSlot icon={Cancel01Icon} size={11} />
    </Link>
  );
}

/** What needs the person. */
function Waiting() {
  const { list, narrowed, openKey } = usePanel();
  const { waiting, came, loaded, failed } = list;
  if (!came || (!loaded && !waiting.length)) return <PanelLoading rows={3} tall faces label="Loading what waits for you" />;
  return (
    <>
      {waiting.length ? (
        <Rows label="Waiting for you" entries={waiting} openKey={openKey} />
      ) : failed.length ? null : (
        <PanelNote>{narrowed ? "Nothing here for this filter" : "Nothing right now"}</PanelNote>
      )}
      {failed.length > 2 ? (
        <PanelError what="some of the Inbox" onRetry={() => failed.forEach(({ retry }) => retry())} />
      ) : (
        failed.map(({ what, retry }) => <PanelError key={what} what={what.replace(/^./, (letter) => letter.toLowerCase())} onRetry={retry} />)
      )}
    </>
  );
}

/** What was answered, or ended by itself: the latest few, or everything. */
function Done() {
  const { list, search, openKey } = usePanel();
  const { handled, handledLoaded } = list;
  if (!handled.length) return handledLoaded ? <PanelNote>Nothing yet</PanelNote> : <PanelLoading rows={2} tall faces label="Loading what is done" />;
  return <Rows label="Done" entries={doneShown(handled, search)} openKey={openKey} />;
}

function SeeAll() {
  const { search, link } = usePanel();
  return (
    <Link {...link({ done: search.done ? undefined : "all" }, true)} activeOptions={{ exact: true }} aria-label={search.done ? "Show only the latest" : "See everything that is done"} className="outline-none">
      {search.done ? "Show fewer" : "See all"}
    </Link>
  );
}

/** A list is drawn this many rows at a time. */
const AT_A_TIME = 100;

function Rows({ label, entries, openKey }: { label: string; entries: readonly InboxEntry[]; openKey: string | null }) {
  const [most, setMost] = useState(AT_A_TIME);
  const { list } = usePanel();
  const { workspace } = useActiveWorkspace();
  const teams = useQuery(teamsQuery(workspace.id)).data;
  const pictures = usePictures();
  const here = Boolean(useMatchRoute()({ ...at.inbox() }));
  const ownChat = useOwnChat();
  const leads = useLead();
  const now = useNow();
  // J may have gone further down than the list is drawn.
  const shown = entries.slice(0, Math.max(most, entries.findIndex((entry) => entry.key === openKey) + 1));
  const leaving = openKey ? list.find(openKey)?.line.chatId : null;
  return (
    <ul aria-label={label} data-inbox-rows="" className="flex flex-col px-2">
      {shown.map(({ key, at: when, kind, item, line }) => {
        const team = line.teamId ? teams?.find((each) => each.id === line.teamId) : undefined;
        const place = kind.place?.(item);
        const open = (event: MouseEvent) => {
          // With one of these it opens in a tab of its own, and this page stays as it is.
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          if (key !== openKey) return openItemClock.ask(key, performance.now(), true);
          event.preventDefault();
          // ↵ on the open one goes on to where it came from, as it does on the page.
          if (event.detail === 0 && place) leads(place);
          else focusItemPage();
        };
        const row = (
          <PanelItem
            data-inbox-row={key}
            face={<ItemFace face={line.face} pictures={pictures} />}
            title={line.title}
            selected={key === openKey}
            time={rowTime(when, now)}
            line={{
              text: [line.from, line.note].filter(Boolean).join(" · "),
              tags: line.tag ? (
                <Tag size="row" tone={line.tag.tone}>
                  {line.tag.label}
                </Tag>
              ) : null,
            }}
            endIcon={team ? <TeamFolderSquare team={team} size={11} /> : undefined}
            onDoubleClick={place ? () => leads(place) : undefined}
            render={
              <Link
                {...at.inbox()}
                search={(previous: Record<string, unknown>) => ({ ...(here ? previous : {}), item: key, lead: undefined, ...ownChat(line.chatId, leaving) })}
                onClick={open}
                // Its page comes with the first one of its kind that opens. This one is about to.
                onPointerEnter={() => void kind.View.preload?.().catch(() => undefined)}
              />
            }
            menu={
              place ? (
                <DropdownMenu>
                  <DropdownMenuTrigger render={<RowButton label={`More for ${line.title}`} />} />
                  <DropdownMenuContent align="start" side="right" className="w-52">
                    <DropdownMenuItem onClick={() => leads(place)}>
                      <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} aria-hidden />
                      {place.label}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : undefined
            }
          />
        );
        return (
          <li key={key}>
            {place ? (
              <ContextMenu>
                <ContextMenuTrigger render={row} />
                <ContextMenuContent className="w-52">
                  <DropdownMenuItem onClick={() => leads(place)}>
                    <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} aria-hidden />
                    {place.label}
                  </DropdownMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            ) : (
              row
            )}
          </li>
        );
      })}
      {shown.length < entries.length ? <MoreRow label="Show more" icon={ArrowDown01Icon} onClick={() => setMost(shown.length + AT_A_TIME)} /> : null}
    </ul>
  );
}

/** Each team folder with how many wait in it. A click shows only its own, a second one all of them again. */
function ByTeam() {
  const { list, link } = usePanel();
  const { chosen } = useInboxTeam();
  return (
    <TeamFolders
      filter={{ chosen, link: (team) => ({ ...link({ team: team === chosen ? undefined : (team ?? undefined) }, team === chosen), activeOptions: { exact: true } }) }}
      count={(team) => countWords(list.teamCounts.get(team.id) ?? 0)}
    />
  );
}

const latest = (entries: readonly InboxEntry[]) => entries.reduce<number | null>((newest, { at: when }) => Math.max(newest ?? 0, Date.parse(when) || 0), null);

const INBOX_SECTIONS: readonly SidePanelSection[] = [
  {
    id: "waiting",
    label: "Waiting for you",
    Body: Waiting,
    useAction: () => {
      const { narrowed } = usePanel();
      return narrowed ? <Narrowed words={narrowed} /> : null;
    },
    useLatest: () => latest(usePanel().list.waiting),
  },
  {
    id: "done",
    label: "Done",
    Body: Done,
    useAction: () => {
      const { list, search } = usePanel();
      return search.done || doneShown(list.handled, search).length < list.handled.length ? <SeeAll /> : null;
    },
    // On the first day there is none. While nobody knows yet, it keeps its place.
    useVisible: () => {
      const { list, search } = usePanel();
      return list.handled.length > 0 || !list.handledLoaded || Boolean(search.done);
    },
  },
  { id: "teamspaces", label: "Team Folders", Body: ByTeam, useVisible: useHasTeamFolders },
];
