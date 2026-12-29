import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { RowFrame } from "@otterflo/ui/components/panel-row";
import { ArrowDown01Icon, ArrowUp01Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { chatsListQuery } from "@/features/chats/api";
import { showChat } from "@/features/chats/beside/moves";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { filesStore } from "@/features/files/files-store";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, pathIn } from "@/lib/links";
import { isNumber, useStoredState } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import { ChatRows } from "./chat-rows";
import { PanelError, PanelLoading } from "./panel-state";

/*
 * The Chats section (contracts/side-panel.md): every pinned chat first, in pin order (as the API
 * lists them), each with a pin before its time, then the latest unpinned ones by recency. "Show
 * more" adds 10 more at a time, inline, until there are none; "Show less" goes back. How many show
 * is kept for the person on this device. See all, beside the section's name, opens the Chats page.
 * A chat opens beside what's open; each row keeps the chat's menu.
 */

/** How many unpinned chats the section shows before Show more. */
export const LATEST_CHATS = 4;
/** How many more each Show more adds. */
export const MORE_CHATS = 10;

/**
 * The chats the section shows: every pinned one, in the API's order, then `LATEST_CHATS` plus
 * `extra` unpinned ones, newest first; and whether there are more to show.
 */
export function sectionChats(chats: readonly Chat[], extra = 0): { shown: Chat[]; more: boolean } {
  const pinned = chats.filter((chat) => chat.pinned);
  const rest = chats.filter((chat) => !chat.pinned).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const count = LATEST_CHATS + Math.max(0, extra);
  return { shown: [...pinned, ...rest.slice(0, count)], more: rest.length > count };
}

/** How many extra chats a Show more adds to `extra`, and what Show less goes back to. */
export const showMore = (extra: number) => extra + MORE_CHATS;
export const showLess = () => 0;

/** The Chats section shows once there is a chat, and while nobody knows: a new person starts from the box on the page. */
export function useChatsVisible(): boolean {
  const { workspace } = useActiveWorkspace();
  const chats = useQuery(chatsListQuery(workspace.id));
  return !chats.data || chats.data.length > 0;
}

/** "See all", beside the section's name: every chat, on the Chats page. */
export function SeeAllChats() {
  return (
    <Link {...at.chats()} aria-label="See all chats" className="outline-none">
      See all
    </Link>
  );
}

/** The section's shown-more count, per person and workspace on this device. */
export function chatsMoreKey(workspaceId: string): string {
  return personKey(`otterflo.side-panel.${workspaceId}.chats-more`);
}

/** Goes to Home's own page with the cursor in its message box (`?ask=1`), where a new chat starts. */
export function useAskOnHome(): () => Promise<void> {
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  return useCallback(async () => {
    await navigate({ href: `${pathIn(workspace.slug, at.home())}?ask=1` });
    // Not before: with a file still in the address, Home would put its address right and drop the `?ask=1`.
    // The file goes out of view with it, a tab that has no address of its own only here.
    filesStore(workspace.id).goHome();
  }, [navigate, workspace.id, workspace.slug]);
}

/** Starts a new chat: beside the page in view (features/chats/beside), or with none on Home's own page. */
export function useNewChat(): () => void {
  const { workspace } = useActiveWorkspace();
  const askOnHome = useAskOnHome();
  const onWorkbench = useRouterState({ select: (router) => router.matches.some((match) => match.routeId.endsWith("/workbench")) });
  return useCallback(() => {
    if (onWorkbench && filesStore(workspace.id).getSnapshot().tabs.active !== null) showChat(NEW_CHAT);
    else void askOnHome();
  }, [askOnHome, onWorkbench, workspace.id]);
}

/** Show more or Show less: quiet, its chevron where a folder's is, its words where the chats' titles start. */
export function MoreRow({ label, icon, onClick }: { label: string; icon: IconSvgElement; onClick: (event: MouseEvent<HTMLElement>) => void }) {
  return (
    <li>
      <RowFrame
        data-slot="more-row"
        name={label}
        lead={
          <span className="absolute inset-y-0 left-[7px] flex items-center">
            <IconSlot icon={icon} size={14} />
          </span>
        }
        onClick={onClick}
        className="rounded-[9px] pl-7 text-muted-foreground"
      />
    </li>
  );
}

/**
 * These two rows move down or go away with what they do, and the focus of who pressed them by key with them.
 * So it goes to the row that has their place now: counted from the section's start, the first chat that
 * came, or from its end, Show more where Show less was.
 */
function pressMore(event: MouseEvent<HTMLElement>, change: () => void, from: "start" | "end"): void {
  // A press of a key is a click that counts none.
  if (event.detail !== 0) return change();
  const pressed = event.target as Element;
  const section = pressed.closest("section");
  const rows = () => [...(section?.querySelectorAll<HTMLElement>("[data-slot=row-control]") ?? [])];
  const before = rows();
  const place = before.findIndex((row) => row.contains(pressed)) - (from === "end" ? before.length : 0);
  flushSync(change);
  rows().at(place)?.focus();
}

/** Show more while there are more, Show less once more are shown than at first. */
export function MoreRows({ more, extra, onExtra }: { more: boolean; extra: number; onExtra: (next: (extra: number) => number) => void }) {
  return (
    <>
      {more ? <MoreRow label="Show more" icon={ArrowDown01Icon} onClick={(event) => pressMore(event, () => onExtra(showMore), "start")} /> : null}
      {extra > 0 ? <MoreRow label="Show less" icon={ArrowUp01Icon} onClick={(event) => pressMore(event, () => onExtra(showLess), "end")} /> : null}
    </>
  );
}

export function ChatsSectionRows() {
  const { workspace } = useActiveWorkspace();
  const chats = useQuery(chatsListQuery(workspace.id));
  const [extra, setExtra] = useStoredState(chatsMoreKey(workspace.id), 0, isNumber);
  if (chats.isPending) return <PanelLoading rows={LATEST_CHATS} tall />;
  if (!chats.data) return <PanelError what="your chats" onRetry={() => void chats.refetch()} />;
  const { shown, more } = sectionChats(chats.data, extra);
  return (
    <ChatRows label="Latest chats" chats={shown}>
      <MoreRows more={more} extra={extra} onExtra={setExtra} />
    </ChatRows>
  );
}
