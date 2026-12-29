import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, type RefObject } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { useTeamFilter } from "@/features/side-panel/team-filter";
import type { Routine } from "./types";
import { useRoutines } from "./use-routines";

/** The routine somebody asked for in this chat, once it is there: theirs, new, and with this chat for its own, or without one because it makes tasks. */
export function madeHere(routines: readonly Pick<Routine, "id" | "owner" | "action">[], { before, chat, readerId }: { before: ReadonlySet<string>; chat: string | null; readerId: string }): string | null {
  if (!chat) return null;
  const made = routines.find(({ id, owner, action }) => !before.has(id) && owner.userId === readerId && (action.kind === "task" || action.chatId === chat));
  return made?.id ?? null;
}

/** Somebody has the cursor in words of their own on this page. Those that stood in the line at first are its placeholder too. */
const isWriting = (page: HTMLElement | null): boolean => {
  const { activeElement: field } = document;
  return field instanceof HTMLTextAreaElement && Boolean(page?.contains(field)) && field.value.trim() !== "" && field.value !== field.placeholder;
};

/**
 * A page with nothing on it but a line to ask in goes on to the routine that was asked for, once it is made.
 * `waits`: the page is that empty now. A list stops being empty by the same routine, so it still goes on.
 */
export function useOpensWhatIsMade(page: RefObject<HTMLElement | null>, waits: boolean): void {
  const { me } = useActiveWorkspace();
  const routines = useRoutines().data;
  const { chat } = useChatBeside();
  const { chosen } = useTeamFilter();
  const navigate = useNavigate();
  const before = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (!routines) return;
    const made = before.current && madeHere(routines, { before: before.current, chat, readerId: me.user.id });
    const routine = made ? routines.find(({ id }) => id === made) : undefined;
    // A routine that came otherwise was there before, whatever is asked for next.
    if (waits || routine) before.current = new Set(routines.map(({ id }) => id));
    // The chat it was asked in stays beside it.
    if (routine && !isWriting(page.current)) void navigate({ ...at.routine(routine), search: chosen ? { team: chosen } : {} });
  }, [routines, chat, waits]);
}
