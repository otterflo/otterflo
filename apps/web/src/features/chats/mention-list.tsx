import { useEffect, useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { CommandHighlight } from "@otterflo/ui/components/command";
import { Face } from "@otterflo/ui/components/face";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, type AgentEntry } from "@/lib/agents";
import type { FileEntry } from "@/lib/tree/tree-state";
import { rankByMatch } from "@/shell/commands";
import { displayNameAt, fileRoleAt } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { comboboxOptionId } from "./combobox";
import { findNames } from "./mention";

/*
 * The list "@" opens at the message box: in a chat with other people its people and the agents that
 * can answer, then the files of the workspace; in a chat of one's own the files alone. The field keeps
 * the focus and points at the highlighted option (./combobox.ts). It opens above the box, and under it
 * where there is no room above (Home's, near the top of the page).
 */

/** Someone a message can name. */
export type Mentionable = { kind: "person"; id: string; name: string; image: string | null } | { kind: "agent"; id: string; name: string; agent: AgentEntry };

export type MentionOption = Mentionable | { kind: "file"; id: string; name: string; entry: FileEntry };

/** At most this many of each kind: the rest is a letter or two away. */
const MOST = { person: 5, agent: 4, file: 8 } as const;

/** A file as an option, by the name Files shows (W74). */
export const fileOption = (entry: FileEntry): MentionOption => ({ kind: "file", id: entry.node.id, name: displayNameAt(entry.node.name, entry.path), entry });

/**
 * What the list shows for what is typed after the "@": people and agents by how their names begin,
 * then files by their name, then by their path. Of each the best match is first.
 */
export function mentionOptions(query: string, mentionable: readonly Mentionable[], files: readonly FileEntry[]): MentionOption[] {
  const named = (kind: Mentionable["kind"]) => {
    const some = mentionable.filter((each) => each.kind === kind);
    return (query ? findNames(query, some) : some).slice(0, MOST[kind]);
  };
  const people = [...named("person"), ...named("agent")];
  if (!query) return [...people, ...files.slice(0, MOST.file).map(fileOption)];
  const byName = rankByMatch(files, query, (entry) => displayNameAt(entry.node.name, entry.path), MOST.file).map(({ item }) => item);
  const found = new Set(byName.map((entry) => entry.node.id));
  const byPath =
    byName.length < MOST.file
      ? rankByMatch(
          files.filter((entry) => !found.has(entry.node.id)),
          query,
          (entry) => entry.path,
          MOST.file - byName.length,
        ).map(({ item }) => item)
      : [];
  return [...people, ...[...byName, ...byPath].map(fileOption)];
}

/** The names more than one person here has: those say their address too. */
export function repeatedNames(mentionable: readonly Mentionable[]): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const { kind, name } of mentionable) {
    if (kind !== "person") continue;
    if (seen.has(name)) twice.add(name);
    seen.add(name);
  }
  return twice;
}

/** The list's height when there is room for it, and the least it is given. */
const TALL = 288;
const LEAST = 96;
/** What stays free between the list, the box and the edge. */
const GAP = 8;

export interface ListPlace {
  side: "above" | "below";
  height: number;
}

/**
 * Where the list goes: above the box when there is room for all of it, else on the side with more,
 * as high as fits there. It goes by the most it can hold, not by what it holds now, so it stays where
 * it is while the person types.
 */
export function listPlace(box: { top: number; bottom: number }, clip: { top: number; bottom: number }): ListPlace {
  const above = box.top - clip.top - GAP;
  const below = clip.bottom - box.bottom - GAP;
  const side = above >= TALL || above >= below ? "above" : "below";
  return { side, height: Math.max(LEAST, Math.min(TALL, Math.floor(side === "above" ? above : below))) };
}

/** What cuts the list off: the window, and every scroller or clipped box around the message box. */
function clipOf(box: HTMLElement): { top: number; bottom: number } {
  const clip = { top: 0, bottom: window.innerHeight };
  for (let around = box.parentElement; around; around = around.parentElement) {
    if (getComputedStyle(around).overflowY === "visible") continue;
    const { top, bottom } = around.getBoundingClientRect();
    clip.top = Math.max(clip.top, top);
    clip.bottom = Math.min(clip.bottom, bottom);
  }
  return clip;
}

/** The list's place at `box`, measured before it shows and again when the window changes. */
export function useListPlace(box: RefObject<HTMLElement | null>, open: boolean): ListPlace {
  const [place, setPlace] = useState<ListPlace>({ side: "above", height: TALL });
  useLayoutEffect(() => {
    if (!open || !box.current) return;
    const measure = () => {
      if (!box.current) return;
      const next = listPlace(box.current.getBoundingClientRect(), clipOf(box.current));
      setPlace((now) => (now.side === next.side && now.height === next.height ? now : next));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [box, open]);
  return place;
}

const HEADINGS = { person: "People", agent: "Agents", file: "Files" } as const;

export function MentionList({
  listId,
  options,
  query,
  activeIndex,
  loaded,
  onPick,
  detailOf,
  place = { side: "above", height: TALL },
}: {
  listId: string;
  options: readonly MentionOption[];
  query: string;
  activeIndex: number;
  /** The files have loaded. */
  loaded: boolean;
  onPick: (option: MentionOption) => void;
  /** What stands at the right of an option: a file's folder, the address of one of two people of the same name. */
  detailOf: (option: MentionOption) => string | null;
  place?: ListPlace;
}) {
  // Keep the highlighted option in view as ↑ and ↓ move through a long list.
  useEffect(() => {
    document.getElementById(comboboxOptionId(listId, activeIndex))?.scrollIntoView({ block: "nearest" });
  }, [listId, activeIndex]);

  const groups = (["person", "agent", "file"] as const).flatMap((kind) => {
    const from = options.findIndex((option) => option.kind === kind);
    return from === -1 ? [] : [{ kind, from, items: options.filter((option) => option.kind === kind) }];
  });
  const note = !loaded ? "Loading files" : options.length > 0 ? null : query ? `Nothing here is called “${query}”` : "No files yet";

  return (
    <div
      id={listId}
      role="listbox"
      aria-label={groups.some(({ kind }) => kind !== "file") ? "People, agents and files" : "Files"}
      style={{ maxHeight: place.height }}
      className={cn(
        "absolute right-0 left-0 z-20 flex flex-col overflow-y-auto overscroll-contain rounded-lg border border-line-raised bg-popover p-1 text-popover-foreground shadow-popover",
        place.side === "above" ? "bottom-full mb-1" : "top-full mt-1",
      )}
      // Keep the focus in the field: the list is only a helper for it.
      onMouseDown={(event) => event.preventDefault()}
    >
      {groups.map(({ kind, from, items }) => (
        <div key={kind} role="group" aria-labelledby={`${listId}-${kind}`} className="flex shrink-0 flex-col">
          <div id={`${listId}-${kind}`} className="px-1.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
            {HEADINGS[kind]}
          </div>
          {items.map((option, at) => {
            const index = from + at;
            const detail = detailOf(option);
            const ranges = query ? (rankByMatch([option], query, () => option.name)[0]?.match.ranges ?? []) : [];
            return (
              <div
                key={option.id}
                id={comboboxOptionId(listId, index)}
                role="option"
                aria-selected={index === activeIndex}
                onClick={() => onPick(option)}
                className={cn("flex h-[30px] shrink-0 cursor-default items-center gap-2 rounded-sm px-1.5 text-left text-sm text-foreground", index === activeIndex ? "bg-accent" : "hover:bg-accent")}
              >
                <OptionMark option={option} />
                {/* The name says which one it is: in a narrow box its folder is cut first. */}
                <span className={cn("truncate", detail ? "max-w-[70%] shrink-0" : "min-w-0")}>
                  <CommandHighlight text={option.name} ranges={ranges} />
                </span>
                {detail ? <span className="min-w-0 flex-1 truncate pl-3 text-right text-xs text-muted-foreground">{detail}</span> : null}
              </div>
            );
          })}
        </div>
      ))}
      {note ? <div className="px-1.5 py-1.5 text-sm text-muted-foreground">{note}</div> : null}
    </div>
  );
}

/** 20 px for everyone, so the names line up under each other. */
function OptionMark({ option }: { option: MentionOption }): ReactNode {
  if (option.kind === "person") return <Face name={option.name} picture={option.image} size={20} aria-hidden />;
  return (
    <span className="flex size-5 shrink-0 items-center justify-center">
      {option.kind === "agent" ? (
        <AgentLogo agent={option.agent} size={18} />
      ) : (
        <NodeIcon name={option.entry.node.name} mediaType={option.entry.node.mediaType} role={fileRoleAt(option.entry.node.name, option.entry.path)} className="size-4 shrink-0" />
      )}
    </span>
  );
}
