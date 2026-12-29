import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Input } from "@otterflo/ui/components/input";
import { Crumbs, HeaderButton } from "@otterflo/ui/components/page-header";
import { Add01Icon, HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { composing } from "@otterflo/ui/lib/composing";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { usePageAbout, usePointedAt } from "@/features/chats/beside/about";
import { bringChat } from "@/features/chats/beside/moves";
import { useNow } from "@/features/chats/use-now";
import { AskFirst } from "@/features/empty/ask-first";
import { DesignsPicture } from "@/features/empty/pictures";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { placesOf } from "@/features/files/home/place";
import { placeMark } from "@/features/files/home/place-mark";
import { isMyFilesRoot } from "@/features/files/my-files";
import { useCanWrite, useTeamsByRoot } from "@/features/files/use-teams";
import { menuIcon, ROLE_DRAWINGS } from "@/features/icons/drawings";
import { useTeamFilter } from "@/features/side-panel/team-filter";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTreeState, useTreeSyncStatus, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf } from "@/lib/tree/tree-state";
import { PageTop } from "@/shell/page-top";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { aboutDesign } from "../about-design";
import { useDesignKinds } from "../kinds/design-kind";
import { KIND_IDS, kindBasics } from "../kinds/registry";
import { artboardNodes } from "../model/design-files";
import { NewDesignHost } from "../new-design/new-design-dialog";
import { useNewDesignStart } from "../new-design/places";
import { NEW_DESIGN_SHORTCUT, openNewDesign, type NewDesignKind } from "../new-design/store";
import { listEverything } from "./brand-kits";
import { useDesignDialogs } from "./design-menu";
import { filterDesigns, type DesignEntry } from "./list";
import { countDesigns, DESIGNS_SHOWN, pickDesigns, type DesignsSearch, type DesignsShown } from "./search";
import { useNewDesigns } from "./seen";
import { useShapes } from "./shapes";
import { Wall, WallLoading } from "./wall";
import { filesOfDesigns } from "./writing";

/**
 * Designs: every design and brand kit the person can open, as pictures on a wall (./wall.tsx). The
 * address says what shows (./search.ts): a team folder, one kind, by name. A click opens a design, "Ask
 * about this" brings the chat for it.
 */
export function DesignsPage() {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const session = useWorkspaceStorage();
  const search = useSearch({ strict: false }) as DesignsSearch;
  const navigate = useNavigate();
  const { byRoot } = useTeamsByRoot();
  const { team, chosen } = useTeamFilter({ page: at.designs() });
  const canWrite = useCanWrite();
  const now = useNow(60_000);
  const shown: DesignsShown = search.show ?? "all";

  const everything = useMemo(() => listEverything(state, workspace.name), [state, workspace.name]);
  const kinds = useDesignKinds(useMemo(() => everything.flatMap(({ node, isKit }) => (isKit ? [] : [node.id])), [everything]));
  const inTeam = useMemo(() => pickDesigns(everything, kinds, { shown: "all", rootId: team?.rootId }), [everything, kinds, team?.rootId]);
  const counts = useMemo(() => countDesigns(inTeam, kinds), [inTeam, kinds]);
  const picked = useMemo(() => pickDesigns(inTeam, kinds, { shown, sort: search.sort }), [inTeam, kinds, shown, search.sort]);

  const [query, setQuery] = useState<string | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  const found = useMemo(() => filterDesigns(picked, query ?? ""), [picked, query]);

  const [pointed, setPointed] = useState<string | null>(null);
  const pointedAt = everything.find(({ node }) => node.id === pointed) ?? null;
  usePageAbout(null, team?.rootId);
  usePointedAt(
    pointedAt && {
      ...aboutDesign({ ...pointedAt.node, name: pointedAt.stem }, artboardNodes(state, pointedAt.node.id).length, canWrite(pointedAt.node.rootId, pointedAt.node.id)),
      onClear: () => setPointed(null),
    },
  );
  const onAsk = useCallback((design: DesignEntry) => {
    setPointed(design.node.id);
    bringChat();
  }, []);

  const myFiles = useMemo(() => childrenOf(state, null).find(isMyFilesRoot) ?? null, [state]);
  const { openDialog, dialogs } = useDesignDialogs();
  const shapes = useShapes(workspace.id);
  const fresh = useNewDesigns();
  const { nodes } = useAgentActivity();
  const writing = useMemo(() => filesOfDesigns(state, nodes), [state, nodes]);
  const teamOf = useMemo(() => {
    const places = placesOf(state, byRoot);
    const marks = new Map<string, ReturnType<typeof placeMark>>();
    return (rootId: string) => {
      const mark = marks.get(rootId) ?? placeMark(places.ofRoot(rootId));
      marks.set(rootId, mark);
      return mark;
    };
    // Of the tree it takes only which folder is the person's own.
  }, [byRoot, myFiles?.id]);

  const start = useNewDesignStart();
  const newDesign = start ? (kind: NewDesignKind = "ui") => openNewDesign(start, kind) : null;
  const go = (change: Partial<DesignsSearch>) => void navigate({ ...at.designs(), search: (previous: Record<string, unknown>) => ({ ...previous, ...change }) });
  const kind = DESIGNS_SHOWN.find(({ id }) => id === shown)!;

  let content: ReactNode;
  if (!state.loaded) content = <NotLoaded />;
  else if (everything.length === 0) content = <EmptyState picture={<DesignsPicture />} title="Nothing drawn yet" ask={<AskFirst words="Draw a one-page pitch" label="What to draw" />} />;
  else if (found.length > 0) {
    content = (
      <Wall
        designs={found}
        place={`${shown} ${search.sort ?? ""} ${chosen ?? ""}`}
        query={query ?? ""}
        wideFirst={!search.sort}
        kinds={kinds}
        shapes={shapes}
        source={{ storage: session?.storage ?? null, workspaceId: workspace.id, state }}
        teamOf={teamOf}
        fresh={fresh}
        writing={writing}
        pointedId={pointedAt?.node.id ?? null}
        now={new Date(now)}
        onAsk={onAsk}
        openDialog={openDialog}
      />
    );
  } else if (query?.trim()) content = <p className="px-6 py-16 text-center text-sm text-muted-foreground">No designs match “{query.trim()}”.</p>;
  else {
    const kindId = shown === "cad" || shown === "pcb" ? shown : null;
    content = (
      <EmptyState
        icon={<ColorIcon name={kindId ? ROLE_DRAWINGS[kindId] : menuIcon("design")} size={72} />}
        title={`No ${kind.none} ${team ? `in ${team.name} ` : ""}yet`}
        action={
          newDesign && shown !== "kits" && (!team || canWrite(team.rootId)) ? (
            <Button size="page" onClick={() => newDesign(kindId ?? "ui")}>
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" />
              {kindId ? `New ${kindBasics(kindId).label}` : "New design"}
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <PageTop
        actions={
          everything.length > 0 ? (
            <>
              {query === null ? null : <FindField query={query} onChange={setQuery} onLeave={() => more.current?.focus()} onFirst={found[0] ? () => void navigate(at.design(found[0]!.node)) : undefined} />}
              <DropdownMenu>
                <DropdownMenuTrigger render={<ChoiceButton variant="ghost">{search.sort === "name" ? "Name" : "Newest first"}</ChoiceButton>} />
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuRadioGroup value={search.sort ?? "newest"} onValueChange={(value: string) => go({ sort: value === "name" ? "name" : undefined })}>
                    <DropdownMenuRadioItem value="newest" closeOnClick>
                      Newest first
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="name" closeOnClick>
                      Name
                    </DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuRadioGroup value={shown} onValueChange={(value: DesignsShown) => go({ show: value === "all" ? undefined : value })}>
                    {DESIGNS_SHOWN.map(({ id, label }) => (
                      <DropdownMenuRadioItem key={id} value={id} closeOnClick>
                        <span className="flex-1">{label}</span>
                        <span className="text-muted-foreground">{counts[id]}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger ref={more} render={<HeaderButton label="More" />} />
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => setQuery((typed) => typed ?? "")}>
                    <HugeiconsIcon icon={Search01Icon} strokeWidth={1.5} />
                    Find a design
                  </DropdownMenuItem>
                  {newDesign ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => newDesign()}>
                        <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
                        New design
                        <DropdownMenuShortcut>{formatShortcut(NEW_DESIGN_SHORTCUT)}</DropdownMenuShortcut>
                      </DropdownMenuItem>
                      {KIND_IDS.map((id) => (
                        <DropdownMenuItem key={id} onClick={() => newDesign(id)}>
                          <HugeiconsIcon icon={kindBasics(id).icon} strokeWidth={1.5} />
                          New {kindBasics(id).label}
                        </DropdownMenuItem>
                      ))}
                    </>
                  ) : null}
                  <DropdownMenuSeparator />
                  <RefreshMenuItem />
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : null
        }
      >
        <Crumbs
          items={[
            { icon: <ColorIcon name={menuIcon("design")} />, label: "All designs", ...(team || search.show ? { render: <Link {...at.designs()} search={everythingShown} activeOptions={THIS_VIEW} /> } : {}) },
            ...(team ? [{ icon: <TeamFolderSquare team={team} size={16} />, label: team.name, ...(search.show ? { render: <Link {...at.designs()} search={everyKind} activeOptions={THIS_VIEW} /> } : {}) }] : []),
            ...(search.show ? [{ label: kind.title }] : []),
          ]}
        />
      </PageTop>
      <h1 className="sr-only">Designs</h1>
      {content}
      {state.loaded ? <NoNews /> : null}
      {dialogs}
      <NewDesignHost />
    </div>
  );
}

/** A link to the wall is the page that is open only when it shows the same. */
const THIS_VIEW = { exact: true, includeSearch: true };
const everythingShown = (previous: Record<string, unknown>) => ({ ...previous, show: undefined, team: undefined });
const everyKind = (previous: Record<string, unknown>) => ({ ...previous, show: undefined });

/** Looks through the names on the wall. ↵ opens the first one, Escape shows all of them again and goes back to ···. */
function FindField({ query, onChange, onLeave, onFirst }: { query: string; onChange: (query: string | null) => void; onLeave: () => void; onFirst?: () => void }) {
  return (
    <div className="relative w-48 min-w-24">
      <HugeiconsIcon icon={Search01Icon} strokeWidth={1.5} aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        autoFocus
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => {
          if (!query.trim()) onChange(null);
        }}
        onKeyDown={(event) => {
          if (composing(event.nativeEvent)) return;
          if (event.key === "Escape") {
            // For the field only: Escape can also stop an agent.
            event.preventDefault();
            event.stopPropagation();
            onLeave();
            onChange(null);
          } else if (event.key === "Enter" && query.trim()) onFirst?.();
        }}
        placeholder="Find a design"
        aria-label="Find a design"
        className="pl-8"
      />
    </div>
  );
}

/** Nothing is known yet: the wall's shape in gray, or that it can't be read. */
function NotLoaded() {
  const { status } = useTreeSyncStatus();
  const session = useWorkspaceStorage();
  if (status !== "error") return <WallLoading />;
  return (
    <EmptyState
      icon={<ColorIcon name={menuIcon("design")} size={72} />}
      title="Can't load your designs"
      action={
        <Button size="page" variant="outline" onClick={() => session?.sync.reconnectNow()}>
          Try again
        </Button>
      }
    />
  );
}

/** How long the connection may be gone before the page says so. */
const QUIET_MS = 5_000;

/** The connection is gone: what is on the wall stays, and may be older than the page seems. Over the wall, so nothing moves. */
function NoNews() {
  const { status, feed } = useTreeSyncStatus();
  const session = useWorkspaceStorage();
  const gone = status === "error" || feed === "reconnecting";
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!gone) return setLong(false);
    const timer = setTimeout(() => setLong(true), QUIET_MS);
    return () => clearTimeout(timer);
  }, [gone]);
  if (!gone || !long) return null;
  return (
    <div role="status" className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-line-raised bg-card py-1 pr-1 pl-3 text-sm whitespace-nowrap text-muted-foreground shadow-popover">
      Couldn't load new changes
      <Button size="sm" variant="ghost" onClick={() => session?.sync.reconnectNow()}>
        Try again
      </Button>
    </div>
  );
}
