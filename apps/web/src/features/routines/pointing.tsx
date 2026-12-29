import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { usePageAbout, usePointedAt } from "@/features/chats/beside/about";
import { useNewChatUntouched } from "@/features/chats/beside/new-chat";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { useEscape } from "@/features/tasks/page-keys";
import type { Routine } from "./types";
import { useRoutineChat } from "./use-routines";

/*
 * "Ask about this" for a routine and for what stands on its page: a line of its instructions, when it
 * runs, something it wrote, a run. It brings the chat that knows the routine and puts the cursor in its
 * box. Pointing never sends anything.
 */

/**
 * Brings a chat to ask about a routine in, with the cursor in its box: the one on screen, unless that is a
 * new one nobody has written in, or there is none. Then the routine's own, which knows it best, for who
 * can open it.
 */
export function useBringChat(): (routine: Pick<Routine, "action" | "owner">) => void {
  const { workspace } = useActiveWorkspace();
  const { chat, show } = useChatBeside();
  const untouched = useNewChatUntouched(workspace.id);
  const chatOf = useRoutineChat();
  return useCallback(
    (routine) => {
      const nobody = chat === null || (chat === NEW_CHAT && untouched);
      show((nobody ? chatOf(routine) : null) ?? chat ?? NEW_CHAT, { focus: true });
    },
    [chat, show, untouched, chatOf],
  );
}

/** The folder a routine is in, for a chat about it to work in. */
export function useFolderNode(routine: Pick<Routine, "folder"> | null): string | undefined {
  const tree = useTreeState();
  return routine ? nodeAtPath(tree, routine.folder.path)?.id : undefined;
}

/** A part of a routine's page. */
export interface RoutinePart {
  kind: "line" | "schedule" | "lane" | "result" | "run";
  /** Which of its kind: a line's number, a run's id. */
  id: string;
  /** The words on the chip: "When it runs", "The run on December 21". */
  label: string;
  /** What it says, for the agent. */
  text?: string;
  /** The run it was written in. */
  in?: { id: string; label: string };
}

interface Pointing {
  part: RoutinePart | null;
  /** Points at a part; at the one that is pointed at already, it takes the mark away. */
  point: (part: RoutinePart) => void;
}

const PointingContext = createContext<Pointing>({ part: null, point: () => undefined });

const samePart = (a: RoutinePart | null, b: RoutinePart) => a !== null && a.kind === b.kind && a.id === b.id && a.in?.id === b.in?.id;

/** Whether this part is the one, and how to point at it. */
export function usePart(part: RoutinePart): { pointed: boolean; onAsk: () => void } {
  const { part: now, point } = useContext(PointingContext);
  return { pointed: samePart(now, part), onAsk: () => point(part) };
}

/** Everything that can be pointed at on a routine's page lies in here, in `area`. */
export function RoutinePointing({ routine, area, children }: { routine: Routine; area: RefObject<HTMLElement | null>; children: ReactNode }) {
  const { chat } = useChatBeside();
  const bring = useBringChat();
  const own = useRoutineChat()(routine);
  const folder = useFolderNode(routine);
  const [part, setPart] = useState<RoutinePart | null>(null);
  useEffect(() => setPart(null), [routine.id]);
  useEscape(area, [
    () => {
      setPart(null);
      return part !== null;
    },
  ]);

  const thing = { kind: "routine", id: routine.id } as const;
  // Its own chat is about it already.
  usePageAbout(own !== null && chat === own ? null : { ...thing, label: routine.name, placeholder: routine.canEdit ? "Ask for a change to this routine" : "Ask about this routine" }, folder);
  usePointedAt(part && { ...thing, label: part.label, parts: [part], placeholder: routine.canEdit ? "Ask for a change to it" : "Ask about it", onClear: () => setPart(null) });

  const { action, owner } = routine;
  const point = useCallback(
    (next: RoutinePart) => {
      setPart((now) => (samePart(now, next) ? null : next));
      bring({ action, owner });
    },
    [bring, action, owner],
  );
  const value = useMemo(() => ({ part, point }), [part, point]);
  return <PointingContext value={value}>{children}</PointingContext>;
}
