import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { usePageAbout, usePointedAt } from "@/features/chats/beside/about";
import { menuIcon } from "@/features/icons/drawings";
import { partInput, partLabel, samePart, type ChangePart } from "./change-parts";
import { useChatForChange } from "./own-chat";

/*
 * "Ask about this" on a change's page. What is pointed at gets a ring. For a change that came from a
 * chat, or from nobody's, its name goes on the message box and the cursor into it. A task has no message
 * box: there a small one opens at the place itself. Pointing never sends anything.
 */

interface Pointing {
  /** What is pointed at. */
  part: ChangePart | null;
  /** Points at a part; at the one that is pointed at already, it takes the mark away. */
  point: (part: ChangePart) => void;
  /** What opens at the part itself. */
  here: ReactNode;
}

const PointingContext = createContext<Pointing | null>(null);
const NOWHERE: Pointing = { part: null, point: () => undefined, here: null };

export const usePointing = (): Pointing => useContext(PointingContext) ?? NOWHERE;

/** Whether this part is the one, how to point at it, and what to draw at it while it is. Outside a change's page, as on a task, there is no `onAsk`. */
export function usePart(part: ChangePart): { pointed: boolean; onAsk?: () => void; here: ReactNode } {
  const pointing = useContext(PointingContext);
  if (!pointing) return { pointed: false, here: null };
  const pointed = samePart(pointing.part, part);
  return { pointed, onAsk: () => pointing.point(part), here: pointed ? pointing.here : null };
}

/** What the message box calls a change: the thing itself, whichever part of it somebody points at. */
export interface ChangeThing {
  /** `<repository>/<number>` for a pull request, a branch's id without one: as the API knows it. Null for one it can't be asked about. */
  about: { kind: "pull" | "branch"; id: string } | null;
  title: string;
  /** The chat it came from, for someone who can open it. */
  chatId: string | null;
  /** An agent made it, and can go on with it. */
  byAgent: boolean;
  /** The folder a new chat about it works in. */
  folderId?: string | null;
}

const icon = <ColorIcon name={menuIcon("code")} size={14} />;

/**
 * Everything that can be pointed at on a change's page lies in here. `here` draws what opens at the place
 * itself, for a change whose agent isn't in a chat.
 */
export function ChangePointing({ thing, here, children }: { thing: ChangeThing; here?: (part: ChangePart, done: () => void) => ReactNode; children: ReactNode }) {
  const { toItsAgent, openToAsk } = useChatForChange(thing.chatId);
  const [part, setPart] = useState<ChangePart | null>(null);
  const { kind, id } = thing.about ?? {};
  useEffect(() => setPart(null), [kind, id]);

  const about = kind && id ? { kind, id, icon, placeholder: thing.byAgent && toItsAgent ? "Ask for a change" : "Ask about this change" } : null;
  usePageAbout(about && { ...about, label: thing.title }, thing.folderId);
  usePointedAt(about && part && !here ? { ...about, parts: [partInput(part)], label: partLabel(part), onClear: () => setPart(null) } : null);

  const inPlace = here !== undefined;
  const point = useCallback(
    (next: ChangePart) => {
      setPart((now) => (samePart(now, next) ? null : next));
      if (!inPlace) openToAsk();
    },
    [inPlace, openToAsk],
  );
  const drawn = part && here ? here(part, () => setPart(null)) : null;
  const value = useMemo(() => ({ part, point, here: drawn }), [part, point, drawn]);
  return <PointingContext value={value}>{children}</PointingContext>;
}
