import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useRef, type PointerEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, ArrowDown01Icon, ArrowRight01Icon, FilterIcon, HugeiconsIcon, Message01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { chatsApi, chatsListQuery } from "@/features/chats/api";
import { shortTimeAgo } from "@/features/chats/format";
import { queryKeys } from "@/lib/api/queries";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isBoolean, isNumber, useStoredState } from "@/lib/local-storage";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, pathOf } from "@/lib/tree/tree-state";
import { useLayoutState } from "@/shell/layout-store";
import { displayName } from "./display-name";
import { useFilesState } from "./files-store";

/*
 * Chats under the files (Paper "Web app · Files side panel", W92): the workspace's recent chats
 * at the bottom of the Files side panel, like VS Code's Timeline. A row opens the chat in the
 * chat column beside the file; the filter narrows to the person's own chats or to those that used
 * the open file. The section's height and whether it's folded are kept on this device.
 */

export type ChatsFilter = "all" | "mine" | "file";
const isFilter = (value: unknown): value is ChatsFilter => value === "all" || value === "mine" || value === "file";

/** Rows shown before "Show all in Chats". */
export const SECTION_ROWS = 20;
export const SECTION_HEIGHT = { default: 240, min: 96, max: 560 } as const;

export function clampSectionHeight(height: number): number {
  return Math.round(Math.min(Math.max(height, SECTION_HEIGHT.min), SECTION_HEIGHT.max));
}

/** The chats a filter shows, newest first as the API gives them. */
export function filterChats(chats: readonly Chat[], filter: ChatsFilter, userId: string, usingFile: readonly Chat[] | undefined): Chat[] {
  if (filter === "file") return [...(usingFile ?? [])];
  if (filter === "mine") return chats.filter((chat) => chat.createdBy === userId);
  return [...chats];
}

const FILTER_LABELS: Record<ChatsFilter, string> = { all: "All", mine: "Mine", file: "This file" };

export function FilesChatsSection() {
  const { me, workspace } = useActiveWorkspace();
  const files = useFilesState(workspace.id);
  const tree = useTreeState();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { chat?: string };
  const { panels } = useLayoutState();
  const [collapsed, setCollapsed] = useStoredState("otterflo.files.chats.collapsed", false, isBoolean);
  const [storedHeight, setHeight] = useStoredState("otterflo.files.chats.height", SECTION_HEIGHT.default, isNumber);
  const [filter, setFilter] = useStoredState<ChatsFilter>("otterflo.files.chats.filter", "all", isFilter);
  const height = clampSectionHeight(storedHeight);

  const open = files.tabs.active ? getNode(tree, files.tabs.active) : undefined;
  const file = open?.kind === "file" ? open : undefined;
  const filePath = file ? (pathOf(tree, file.id) ?? file.path) : undefined;

  const all = useQuery(chatsListQuery(workspace.id));
  const usingFile = useQuery({
    queryKey: [...queryKeys.chats(workspace.id), "file", file?.id ?? null, filePath ?? null],
    queryFn: () => chatsApi.listChats(workspace.id, { file: file!.id, path: filePath }),
    enabled: filter === "file" && Boolean(file),
  });
  const chats = filterChats(all.data ?? [], filter === "file" && !file ? "all" : filter, me.user.id, usingFile.data);
  const shown = chats.slice(0, SECTION_ROWS);

  // The chat column may be hidden (File only): opening a chat shows it again.
  const chatPanel = panels.find((panel) => panel.id === "chat");
  function openChat(chatId: string | undefined) {
    if (chatPanel && !chatPanel.open) chatPanel.toggle();
    void navigate({ to: ".", search: (previous: Record<string, unknown>) => ({ ...previous, chat: chatId }) });
  }

  // The handle between the tree and the section: dragging up makes the section taller.
  const drag = useRef<{ y: number; height: number } | null>(null);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || collapsed) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { y: event.clientY, height };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setHeight(clampSectionHeight(drag.current.height + drag.current.y - event.clientY));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const count = filter === "file" && !file ? (all.data?.length ?? 0) : chats.length;
  return (
    <section aria-label="Chats" className="flex shrink-0 flex-col border-t border-border" style={collapsed ? undefined : { height }}>
      {!collapsed ? (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the chats"
          aria-valuenow={height}
          aria-valuemin={SECTION_HEIGHT.min}
          aria-valuemax={SECTION_HEIGHT.max}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => (drag.current = null)}
          onDoubleClick={() => setHeight(SECTION_HEIGHT.default)}
          onKeyDown={(event) => {
            if (event.key === "ArrowUp") setHeight(clampSectionHeight(height + 16));
            else if (event.key === "ArrowDown") setHeight(clampSectionHeight(height - 16));
            else return;
            event.preventDefault();
          }}
          className="group/handle -mt-1 flex h-2 shrink-0 cursor-row-resize items-start justify-center outline-none"
        >
          <span className="mt-0.5 h-[3px] w-8 rounded-full bg-border opacity-0 transition-opacity group-hover/handle:opacity-100 group-focus-visible/handle:opacity-100" />
        </div>
      ) : null}
      <div className="flex h-8 shrink-0 items-center gap-1 pr-1.5 pl-2">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
          className="flex h-6 min-w-0 flex-1 items-center gap-1 rounded-sm pr-1 text-left outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent"
        >
          <HugeiconsIcon
            icon={collapsed ? ArrowRight01Icon : ArrowDown01Icon}
            strokeWidth={1.75}
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <span className="text-xs font-semibold text-foreground">Chats</span>
          <span className="truncate text-xs text-muted-foreground">
            {FILTER_LABELS[filter === "file" && !file ? "all" : filter]} · {count}
          </span>
        </button>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="New chat" onClick={() => openChat(undefined)} />}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent>New chat</TooltipContent>
        </Tooltip>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Show chats" />} />}>
              <HugeiconsIcon icon={FilterIcon} strokeWidth={1.5} />
            </TooltipTrigger>
            <TooltipContent>Show</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuGroup>
            <DropdownMenuLabel>Show</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={filter} onValueChange={(value) => setFilter(value as ChatsFilter)}>
              <DropdownMenuRadioItem value="all" closeOnClick>
                All chats
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="mine" closeOnClick>
                Mine
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="file" disabled={!file} closeOnClick>
                <span className="shrink-0">This file</span>
                {file ? <span className="min-w-0 truncate pr-5 text-xs text-muted-foreground">{displayName(file, tree)}</span> : null}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!collapsed ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {shown.length === 0 && !(all.isPending || (filter === "file" && usingFile.isPending && file)) ? (
            <div className="flex flex-col items-center gap-2 px-2 pt-4 text-center text-xs text-muted-foreground">
              {filter === "file" && file ? "No chats used this file yet" : "No chats yet"}
              <Button size="sm" variant="outline" onClick={() => openChat(undefined)}>
                <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
                New chat
              </Button>
            </div>
          ) : (
            <ul className="flex flex-col">
              {shown.map((chat) => (
                <ChatRow key={chat.id} chat={chat} selected={search.chat === chat.id} onOpen={() => openChat(chat.id)} />
              ))}
              {chats.length > shown.length ? (
                <li>
                  <Link {...at.chats()} className="flex h-[26px] items-center gap-1 rounded-sm pl-[30px] text-xs text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent">
                    Show all {chats.length} in Chats
                    <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
                  </Link>
                </li>
              ) : null}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}

/**
 * A chat in the section, as in the Chats side panel: the halftone sea while an agent works, and
 * still while it waits for someone, with "Waiting" in amber.
 */
export function ChatRow({ chat, selected, onOpen }: { chat: Chat; selected: boolean; onOpen: () => void }) {
  const run = chat.activeRun;
  const waiting = run?.status === "waiting_approval";
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex h-[26px] w-full min-w-0 items-center gap-2 rounded-sm pr-1.5 pl-1.5 text-left text-sm text-sidebar-foreground outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent",
          selected && "bg-tint font-medium text-tint-foreground hover:bg-tint focus-visible:bg-tint-hover",
        )}
      >
        {run ? (
          <HalftoneSea
            state={run.status === "queued" ? "done" : "working"}
            size="glyph"
            label={waiting ? "An agent is waiting for you" : run.status === "queued" ? "Queued" : "An agent is working"}
          />
        ) : (
          <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate">{chat.title ?? "New chat"}</span>
        <span
          className={cn(
            "shrink-0 text-xs tabular-nums",
            waiting ? "font-medium text-warning" : run ? "text-tint-foreground" : "text-muted-foreground",
          )}
        >
          {waiting ? "Waiting" : run ? "now" : shortTimeAgo(chat.updatedAt)}
        </span>
      </button>
    </li>
  );
}
